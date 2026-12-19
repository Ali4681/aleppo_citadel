import { MathUtils, PerspectiveCamera, Spherical, Vector3 } from 'three';

type TargetControl = { target: Vector3; update: () => unknown };
/** Interruptible orbit-aware camera travel; no jump when crossing north. */
export function createCameraFlight(camera: PerspectiveCamera, controls: TargetControl, onState: (moving: boolean) => void, reducedMotion: () => boolean) {
  let route: { start: number; duration: number; from: Vector3; to: Vector3; a: Spherical; b: Spherical; turn: number; lift: number } | undefined;
  const apply = (position: Vector3, target: Vector3) => {
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
  };
  const cancel = () => {
    if (route) {
      route = undefined;
      onState(false);
    }
  };
  return {
    get active() {
      return !!route;
    },
    cancel,
    to(position: Vector3, target: Vector3, duration = 1100, now = performance.now()) {
      if (reducedMotion() || duration <= 0 || (camera.position.distanceToSquared(position) < 1e-8 && controls.target.distanceToSquared(target) < 1e-8)) {
        cancel();
        apply(position, target);
        return;
      }
      const a = new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      const b = new Spherical().setFromVector3(position.clone().sub(target));
      route = {
        start: now,
        duration,
        from: controls.target.clone(),
        to: target.clone(),
        a,
        b,
        turn: MathUtils.euclideanModulo(b.theta - a.theta + Math.PI, Math.PI * 2) - Math.PI,
        lift: Math.min(160, controls.target.distanceTo(target) * 0.18),
      };
      onState(true);
    },
    update(now = performance.now()) {
      if (!route) return false;
      const r = route,
        t = MathUtils.clamp((now - r.start) / r.duration, 0, 1),
        ease = t * t * t * (t * (t * 6 - 15) + 10);
      const target = r.from.clone().lerp(r.to, ease);
      const orbit = new Spherical(
        Math.exp(MathUtils.lerp(Math.log(Math.max(0.01, r.a.radius)), Math.log(Math.max(0.01, r.b.radius)), ease)) + Math.sin(Math.PI * ease) * r.lift,
        MathUtils.lerp(r.a.phi, r.b.phi, ease),
        r.a.theta + r.turn * ease,
      );
      apply(new Vector3().setFromSpherical(orbit).add(target), target);
      if (t >= 1) {
        route = undefined;
        onState(false);
      }
      return true;
    },
  };
}
