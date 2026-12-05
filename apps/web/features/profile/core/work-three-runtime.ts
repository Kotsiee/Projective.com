import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/**
 * work-three-runtime — the slim three.js a portfolio 3D item needs (Decision #688): the engine, the
 * glTF loader, orbit controls and a studio environment. Nothing else: a portfolio model is always a
 * self-contained GLB with no compressed payload (the server refuses Draco, Meshopt and KTX2), so none
 * of the inspector's decoders, and none of their WebAssembly, ride along. Reached only through
 * {@link ./work-three.ts | `loadWorkThree()`}'s dynamic import.
 */
const runtime = { THREE, OrbitControls, RoomEnvironment, GLTFLoader };

export default runtime;
