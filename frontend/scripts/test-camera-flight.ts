import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3, Spherical } from 'three';
import { createCameraFlight } from '../src/lib/map/camera-flight';

const camera = new PerspectiveCamera(),
  states: boolean[] = [];
camera.position.set(0, 50, 100);
const controls = {
  target: new Vector3(),
  update() {
    camera.lookAt(this.target);
  },
};
let reduced = false;
const flight = createCameraFlight(
  camera,
  controls,
  (value) => states.push(value),
  () => reduced,
);
const destination = new Vector3(1000, 40, 600),
  target = new Vector3(900, 0, 500);
flight.to(destination, target, 1000, 0);
assert.equal(flight.active, true);
flight.update(500);
assert.ok(controls.target.x > 0 && controls.target.x < 900);
assert.ok(camera.position.y > 0);
assert.ok(camera.position.distanceTo(destination) > 1);
flight.update(1000);
assert.ok(camera.position.distanceTo(destination) < 1e-8);
assert.ok(controls.target.distanceTo(target) < 1e-8);
assert.deepEqual(states, [true, false]);
// Heading wraps over north by the short route, rather than a full revolution.
controls.target.set(0, 0, 0);
camera.position.setFromSpherical(new Spherical(100, 1, Math.PI - 0.05));
flight.to(new Vector3().setFromSpherical(new Spherical(100, 1, -Math.PI + 0.05)), new Vector3(), 1000, 0);
flight.update(500);
assert.ok(camera.position.z < -50);
flight.cancel();
const stopped = camera.position.clone();
assert.equal(flight.update(1000), false);
assert.ok(camera.position.equals(stopped));
reduced = true;
flight.to(destination, target, 1000, 0);
assert.equal(flight.active, false);
assert.ok(camera.position.equals(destination));
console.log('Passed: interpolated targets, exact final pose, shortest heading, positive altitude, interruption and reduced motion.');
