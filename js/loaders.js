// loaders.js — thin wrapper around GLTFLoader with caching + graceful fallback.
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const loader = new GLTFLoader();
const cache = new Map();
const LOAD_TIMEOUT = 10000; // 10 seconds — prevent indefinite hangs on missing/slow assets

/**
 * Load a GLB and return its root scene. Cached by URL so repeated calls
 * (e.g. instantiating 10 pins) only fetch once and we clone() per instance.
 * Includes timeout protection to prevent indefinite hangs.
 */
export function loadGLB(url) {
  if (cache.has(url)) {
    return Promise.resolve(cache.get(url));
  }
  return new Promise((resolve, reject) => {
    let resolved = false;
    const timeoutId = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        console.error(`[loaders] timeout loading ${url} after ${LOAD_TIMEOUT}ms`);
        reject(new Error(`Timeout loading ${url}`));
      }
    }, LOAD_TIMEOUT);
    
    loader.load(
      url,
      (gltf) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeoutId);
          cache.set(url, gltf.scene);
          resolve(gltf.scene);
        }
      },
      undefined,
      (err) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeoutId);
          console.warn(`[loaders] failed to load ${url}:`, err);
          reject(err);
        }
      }
    );
  });
}

/** Clone a cached scene so each instance has its own transforms/materials. */
export function instance(scene) {
  return scene.clone(true);
}
