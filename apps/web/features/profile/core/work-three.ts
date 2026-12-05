/// <reference lib="dom" />
import type { Group, Object3D, PerspectiveCamera, Scene, Texture, WebGLRenderer } from "three";
import { fitDistance, HOME_DIRECTION } from "@features/inspector/core/model-camera.ts";
import { TURNTABLE_RAD_PER_S } from "./work-motion.ts";

/**
 * work-three — every 3D model a profile's Selected work draws (Decision #688), client-only.
 *
 * **One WebGL context for the whole grid.** Browsers cap live contexts (and lose the oldest past the
 * cap), and a grid of turntables is exactly what reaches it. So every grid tile draws into a plain 2D
 * canvas, and ONE shared renderer renders each visible tile's scene in turn and copies the frame
 * across ({@link mountTurntable}). The inspector's stage, which the reader orbits and zooms, is the
 * only other context ({@link mountOrbitStage}).
 *
 * **Textures load as images, never as fetches.** A portfolio model is always one GLB (the server
 * packs a `.gltf` into one). three's glTF loader would decode its embedded pictures with `fetch()` on
 * a `blob:` URL, which the app's policy refuses (`connect-src` carries no `blob:`); a parser plugin
 * swaps in the `<img>`-based texture loader, which the policy allows (`img-src blob:`).
 */

// #region Runtime

/** The slim runtime, as one namespace object. */
export type WorkThree = typeof import("./work-three-runtime.ts")["default"];

let pending: Promise<WorkThree> | null = null;

/** Fetch (or re-use) the runtime; a failed fetch is forgotten so the next mount retries. */
export function loadWorkThree(): Promise<WorkThree> {
	pending ??= import("./work-three-runtime.ts")
		.then((mod) => mod.default)
		.catch((error: unknown) => {
			pending = null;
			throw error;
		});
	return pending;
}

/** Whether this browser can draw WebGL at all. */
export function webglAvailable(): boolean {
	try {
		const probe = document.createElement("canvas");
		return !!(probe.getContext("webgl2") ?? probe.getContext("webgl"));
	} catch {
		return false;
	}
}

// #endregion

// #region Loading + framing

const bytes = new Map<string, Promise<ArrayBuffer>>();

/** A model file's bytes, fetched once per page however many stages draw it. */
function modelBytes(src: string): Promise<ArrayBuffer> {
	let request = bytes.get(src);
	if (!request) {
		request = fetch(src, { credentials: "omit" }).then((res) => {
			if (!res.ok) throw new Error(`model ${res.status}`);
			return res.arrayBuffer();
		});
		request.catch(() => bytes.delete(src));
		bytes.set(src, request);
	}
	return request;
}

/** Parse a GLB into a fresh scene graph (each stage owns its own copy). */
async function loadModel(rt: WorkThree, src: string): Promise<Object3D> {
	const buffer = await modelBytes(src);
	const loader = new rt.GLTFLoader();
	loader.register((parser) => {
		parser.textureLoader = new rt.THREE.TextureLoader(parser.options.manager);
		return { name: "pj_image_textures" };
	});
	const gltf = await loader.parseAsync(buffer, "");
	return gltf.scene;
}

/** A model centred in a pivot the turntable turns, and the camera distance that frames it. */
interface Framed {
	pivot: Group;
	radius: number;
	distance: number;
}

/** Centre the model on the origin inside a pivot, and place the camera at the opening view. */
function frame(rt: WorkThree, model: Object3D, camera: PerspectiveCamera, aspect: number): Framed {
	const { THREE } = rt;
	const box = new THREE.Box3().setFromObject(model);
	const sphere = box.getBoundingSphere(new THREE.Sphere());
	const radius = sphere.radius > 0 && Number.isFinite(sphere.radius) ? sphere.radius : 1;
	model.position.sub(sphere.center);
	const pivot = new THREE.Group();
	pivot.add(model);
	const distance = fitDistance(radius, camera.fov, aspect);
	camera.position.set(
		HOME_DIRECTION[0] * distance,
		HOME_DIRECTION[1] * distance,
		HOME_DIRECTION[2] * distance,
	);
	camera.near = distance / 100;
	camera.far = distance * 100;
	camera.lookAt(0, 0, 0);
	camera.aspect = aspect;
	camera.updateProjectionMatrix();
	return { pivot, radius, distance };
}

/** A neutral studio light the model's materials reflect, cut once per renderer. */
function studio(rt: WorkThree, renderer: WebGLRenderer): Texture {
	const pmrem = new rt.THREE.PMREMGenerator(renderer);
	const env = pmrem.fromScene(new rt.RoomEnvironment(), 0.04).texture;
	pmrem.dispose();
	return env;
}

function newRenderer(rt: WorkThree, canvas?: HTMLCanvasElement): WebGLRenderer {
	const renderer = new rt.THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setClearColor(0x000000, 0);
	renderer.toneMapping = rt.THREE.NeutralToneMapping;
	return renderer;
}

/** Free a scene graph's GPU resources. */
function disposeGraph(root: Object3D): void {
	root.traverse((node) => {
		const mesh = node as Object3D & {
			geometry?: { dispose(): void };
			material?:
				| { dispose(): void; [key: string]: unknown }
				| Array<{ dispose(): void; [key: string]: unknown }>;
		};
		mesh.geometry?.dispose();
		const materials = Array.isArray(mesh.material)
			? mesh.material
			: mesh.material
			? [mesh.material]
			: [];
		for (const material of materials) {
			for (const value of Object.values(material)) {
				if (value && typeof value === "object" && "isTexture" in value) {
					(value as Texture).dispose();
				}
			}
			material.dispose();
		}
	});
}

// #endregion

// #region The grid's shared turntable

/** What a grid tile can ask of its model. */
export interface TurntableHandle {
	/** Turn on its own (only while visible). */
	setSpinning(on: boolean): void;
	/** On screen — an off-screen tile is never drawn. */
	setVisible(on: boolean): void;
	/** Turn by `rad` about the vertical axis (a drag on a resting model). */
	turn(rad: number): void;
	dispose(): void;
}

interface Spin {
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	scene: Scene;
	camera: PerspectiveCamera;
	pivot: Group;
	spinning: boolean;
	visible: boolean;
	dirty: boolean;
}

interface Shared {
	rt: WorkThree;
	renderer: WebGLRenderer;
	env: Texture;
	spins: Set<Spin>;
	raf: number;
	last: number;
}

let shared: Promise<Shared> | null = null;

function sharedStage(): Promise<Shared> {
	shared ??= loadWorkThree().then((rt) => {
		const renderer = newRenderer(rt);
		renderer.setPixelRatio(1);
		return { rt, renderer, env: studio(rt, renderer), spins: new Set<Spin>(), raf: 0, last: 0 };
	}).catch((error: unknown) => {
		shared = null;
		throw error;
	});
	return shared;
}

function draw(stage: Shared, spin: Spin): void {
	const w = spin.canvas.clientWidth;
	const h = spin.canvas.clientHeight;
	if (!w || !h) return;
	const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
	const pw = Math.round(w * dpr);
	const ph = Math.round(h * dpr);
	if (spin.canvas.width !== pw || spin.canvas.height !== ph) {
		spin.canvas.width = pw;
		spin.canvas.height = ph;
	}
	const target = stage.renderer.domElement;
	if (target.width !== pw || target.height !== ph) stage.renderer.setSize(pw, ph, false);
	if (Math.abs(spin.camera.aspect - w / h) > 1e-3) {
		spin.camera.aspect = w / h;
		spin.camera.updateProjectionMatrix();
	}
	stage.renderer.render(spin.scene, spin.camera);
	spin.ctx.clearRect(0, 0, pw, ph);
	spin.ctx.drawImage(target, 0, 0, pw, ph);
	spin.dirty = false;
}

function tick(stage: Shared, now: number): void {
	const dt = stage.last ? Math.min(0.1, (now - stage.last) / 1000) : 0;
	stage.last = now;
	let again = false;
	for (const spin of stage.spins) {
		if (!spin.visible) continue;
		if (spin.spinning) {
			spin.pivot.rotation.y += dt * TURNTABLE_RAD_PER_S;
			spin.dirty = true;
			again = true;
		}
		if (spin.dirty) draw(stage, spin);
	}
	if (again) {
		stage.raf = requestAnimationFrame((t) => tick(stage, t));
	} else {
		stage.raf = 0;
		stage.last = 0;
	}
}

function wake(stage: Shared): void {
	if (!stage.raf) stage.raf = requestAnimationFrame((t) => tick(stage, t));
}

/**
 * Draw `src` into a grid tile's 2D canvas through the page's one shared renderer. Rejects when the
 * runtime, WebGL or the model cannot load — the tile then keeps its resting glyph.
 */
export async function mountTurntable(
	canvas: HTMLCanvasElement,
	src: string,
): Promise<TurntableHandle> {
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("no 2d context");
	const stage = await sharedStage();
	const { THREE } = stage.rt;
	const model = await loadModel(stage.rt, src);
	const scene = new THREE.Scene();
	scene.environment = stage.env;
	const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 1000);
	const aspect = canvas.clientWidth && canvas.clientHeight
		? canvas.clientWidth / canvas.clientHeight
		: 4 / 3;
	const { pivot } = frame(stage.rt, model, camera, aspect);
	scene.add(pivot);
	const spin: Spin = {
		canvas,
		ctx,
		scene,
		camera,
		pivot,
		spinning: false,
		visible: false,
		dirty: true,
	};
	stage.spins.add(spin);
	return {
		setSpinning(on) {
			if (spin.spinning === on) return;
			spin.spinning = on;
			if (on) wake(stage);
		},
		setVisible(on) {
			spin.visible = on;
			if (on) {
				spin.dirty = true;
				wake(stage);
			}
		},
		turn(rad) {
			spin.pivot.rotation.y += rad;
			spin.dirty = true;
			wake(stage);
		},
		dispose() {
			stage.spins.delete(spin);
			disposeGraph(scene);
		},
	};
}

// #endregion

// #region The inspector's orbit stage

/** What the inspector can ask of its model. */
export interface OrbitHandle {
	/** Turn on its own until the reader takes hold of it. */
	setAutoRotate(on: boolean): void;
	/** Move the camera in (`< 1`) or out (`> 1`) by a factor, within the stage's limits. */
	zoom(factor: number): void;
	/** Back to the opening view. */
	reset(): void;
	dispose(): void;
}

/**
 * Mount an orbitable, zoomable model on its own canvas (the inspector's stage). Dragging orbits,
 * the wheel or a pinch zooms; the turntable stops the moment the reader takes hold.
 */
export async function mountOrbitStage(
	canvas: HTMLCanvasElement,
	src: string,
	opts: { autoRotate: boolean },
): Promise<OrbitHandle> {
	const rt = await loadWorkThree();
	const { THREE } = rt;
	const model = await loadModel(rt, src);
	const renderer = newRenderer(rt, canvas);
	renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
	const env = studio(rt, renderer);
	const scene = new THREE.Scene();
	scene.environment = env;
	const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 1000);
	const size = () => ({ w: canvas.clientWidth || 1, h: canvas.clientHeight || 1 });
	const { pivot, radius, distance } = frame(rt, model, camera, size().w / size().h);
	scene.add(pivot);
	const home = camera.position.clone();

	const controls = new rt.OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.enablePan = false;
	controls.minDistance = radius * 0.6;
	controls.maxDistance = distance * 4;
	controls.autoRotate = opts.autoRotate;
	// OrbitControls turns once every `60 / autoRotateSpeed` seconds: the grid's turntable pace.
	controls.autoRotateSpeed = 60 / ((Math.PI * 2) / TURNTABLE_RAD_PER_S);
	controls.addEventListener("start", () => (controls.autoRotate = false));

	let raf = 0;
	let alive = true;
	const resize = () => {
		const { w, h } = size();
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
	};
	resize();
	const observer = new ResizeObserver(resize);
	observer.observe(canvas);
	const loop = () => {
		if (!alive) return;
		controls.update();
		renderer.render(scene, camera);
		raf = requestAnimationFrame(loop);
	};
	loop();

	return {
		setAutoRotate(on) {
			controls.autoRotate = on;
		},
		zoom(factor) {
			const offset = camera.position.clone().sub(controls.target);
			const next = Math.min(
				controls.maxDistance,
				Math.max(controls.minDistance, offset.length() * factor),
			);
			camera.position.copy(controls.target).add(offset.setLength(next));
		},
		reset() {
			controls.target.set(0, 0, 0);
			camera.position.copy(home);
			pivot.rotation.set(0, 0, 0);
		},
		dispose() {
			alive = false;
			cancelAnimationFrame(raf);
			observer.disconnect();
			controls.dispose();
			disposeGraph(scene);
			env.dispose();
			renderer.dispose();
			renderer.forceContextLoss();
		},
	};
}

// #endregion
