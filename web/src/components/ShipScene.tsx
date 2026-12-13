import { useEffect, useRef } from "react";
import * as T from "three";

// Decorative scale model, independent of the AIS feed.
export default function ShipScene({ paused }: { paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const motion = useRef<(stop: boolean) => void>();
  useEffect(() => {
    const el = canvas.current!;
    const gl = el.getContext("webgl2", { alpha: true, antialias: true });
    if (!gl) {
      el.parentElement?.classList.add("no-webgl");
      return;
    }
    const renderer = new T.WebGLRenderer({ canvas: el, context: gl, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new T.Scene(), ship = new T.Group();
    const camera = new T.OrthographicCamera(-6, 6, 3, -3, .1, 100);
    const sun = new T.DirectionalLight(0xffeed6, 2.25);
    sun.position.set(8, 12, 6);
    const rim = new T.DirectionalLight(0x62eaff, 3);
    rim.position.set(-4, 5, -9);
    scene.add(ship, sun, rim, new T.HemisphereLight(0xd8f6ff, 0x5697b0, 1.75));
    const navy = 0x163951, white = 0xe1f0f1, orange = 0xec5426;
    const blocks: { x: number; y: number; z: number; w: number; h: number; d: number; c: number }[] = [];
    function box(x: number, y: number, z: number, w: number, h: number, d: number, c: number) {
      blocks.push({ x, y, z, w, h, d, c });
    }
    // Tapered, flared bow and contrasting boot stripe
    const stations = [[-5, .71], [-4.5, .91], [3.1, .91], [3.95, .75], [4.62, .44], [5.15, .025]];
    function hull(base: number, height: number, color: number, scale: number) {
      const outline = new T.Shape(
        stations.concat([...stations].reverse().map(([x, z]) => [x, -z])).map(([x, z]) =>
          new T.Vector2(x * scale, z * scale)
        ),
      );
      const mesh = new T.Mesh(
        new T.ExtrudeGeometry(outline, {
          depth: height,
          bevelSegments: 1,
          bevelSize: .025,
          bevelThickness: .015,
        }),
        new T.MeshStandardMaterial({ color }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = base;
      ship.add(mesh);
    }
    hull(-.12, .26, orange, .975);
    hull(.14, .58, navy, 1);
    hull(.72, .035, 0x94b9bc, 1);
    hull(.755, .04, 0x345668, .985);
    const colors = [0xe85d32, 0xe9a344, 0x249a9d, 0x207a98, 0xabe2db, 0x355776, 0xbb4437];
    let seed = 374;
    const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
    for (let bay = 0; bay < 10; bay++) {
      if (bay === 2) continue;
      for (let row = -2; row <= 2; row++) {
        const n = bay === 9 ? 1 : bay < 2 ? 2 : 2 + Math.round(rnd());
        for (let i = 0; i < n; i++) {
          const x = -4.48 + bay * .84, y = .96 + i * .33, z = row * .329;
          const c = colors[Math.floor(rnd() * colors.length)];
          box(x, y, z, .806, .305, .309, c);
          if (row === 2) { for (let k = -5; k <= 5; k++) box(x + k * .066, y, z + .157, .016, .27, .012, c); }
          if (i === n - 1) {
            for (let k = -5; k <= 5; k++) box(x + k * .066, y + .153, z, .014, .009, .28, c);
          }
        }
      }
    }
    // Accommodation block, bridge windows, funnel, antennae and foredeck
    box(-2.8, 1.49, 0, .72, 1.4, 1.23, white);
    for (let i = 0; i < 4; i++) {
      box(-2.8, 1.12 + i * .28, 0, .76, .038, 1.34, 0x9eb9c7);
      for (let k = -2; k <= 2; k++) box(-2.435, 1.23 + i * .28, k * .204, .025, .082, .1, navy);
      for (let k = -1; k <= 1; k++) box(-2.8 + k * .2, 1.23 + i * .28, .619, .1, .083, .023, navy);
    }
    box(-2.72, 2.23, 0, .73, .14, 1.96, white);
    box(-2.72, 2.39, 0, .65, .18, 1.7, navy);
    for (let k = -5; k <= 5; k++) box(-2.39, 2.39, k * .15, .03, .18, .024, white);
    box(-2.72, 2.51, 0, .78, .067, 1.84, white);
    box(-3.23, 1.91, 0, .27, .68, .48, orange);
    box(-3.23, 2.25, 0, .29, .11, .5, navy);
    for (const [x, y] of [[-2.74, 2.54], [4.38, .8]]) {
      box(x, y + .36, 0, .046, .72, .046, white);
      box(x, y + .48, 0, .052, .034, .45, white);
      box(x, y + .73, 0, .08, .07, .08, orange);
    }
    for (let k = 0; k < 26; k++) box(k * .31 - 4.67, .865, .87, .027, .14, .025, white);
    box(-.79, .94, .87, 7.8, .025, .025, white);
    const cargo = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial(), blocks.length);
    blocks.forEach(({ x, y, z, w, h, d, c }, i) => {
      cargo.setMatrixAt(i, new T.Matrix4().makeScale(w, h, d).setPosition(x, y, z));
      cargo.setColorAt(i, new T.Color(c));
    });
    ship.add(cargo);
    // Fine wave contours and foam along the waterline
    const sea = new T.PlaneGeometry(38, 24, 145, 84).rotateX(-Math.PI / 2);
    const water = new T.Mesh(
      sea,
      new T.MeshBasicMaterial({ color: 0x43bee0, wireframe: true, transparent: true, opacity: .11 }),
    );
    scene.add(water);
    const spray = [];
    for (let i = 0; i < 6200; i++) {
      const t = rnd() * 14, side = rnd() > .5 ? 1 : -1;
      const width = Math.min(1, Math.sqrt(t * .65)) * (.94 + t * .045 + rnd() ** 3 * t * .095);
      spray.push(5.13 - t, rnd() * .07, side * (t > 10 && rnd() < .55 ? rnd() * width : width));
    }
    const foam = new T.Points(
      new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(spray, 3)),
      new T.PointsMaterial({ size: 1.5, color: 0x9bfff9, opacity: .54, transparent: true }),
    );
    scene.add(foam);
    let frame = 0, time = 0, last = 0, stop = true, visible = false, angle = 0;
    function render() {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      const extent = Math.max(5.7, 10.9 * h / w);
      camera.top = extent / 2;
      camera.bottom = -extent / 2;
      camera.right = extent * w / h / 2;
      camera.left = -camera.right;
      camera.position.set(6 + angle, 5.6, 13);
      camera.position.y += .56;
      camera.lookAt(0, 1.15, 0);
      camera.updateProjectionMatrix();
      ship.rotation.x = .014 * Math.sin(time);
      ship.position.y = .025 * Math.sin(time * 1.2);
      const pos = sea.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        pos.setY(i, -.06 + .09 * Math.sin(x * 1.6 + z + time) + .06 * Math.sin(z * 2.2 - x * .4 + time));
      }
      pos.needsUpdate = true;
      foam.position.x = .045 * Math.sin(time * 3);
      renderer.render(scene, camera);
    }
    function tick(now: number) {
      if (now - last > 40) {
        time += Math.min(80, now - last) / 1000;
        last = now;
        render();
      }
      frame = requestAnimationFrame(tick);
    }
    function schedule() {
      cancelAnimationFrame(frame);
      if (visible && !stop && !document.hidden) frame = requestAnimationFrame(tick);
    }
    motion.current = (value) => {
      stop = value;
      schedule();
    };
    const resize = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight, false);
      render();
    });
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    resize.observe(el);
    view.observe(el);
    const tilt = (e: PointerEvent) => {
      if (!stop && e.pointerType === "mouse") angle = 2 * (e.offsetX / el.clientWidth - .5);
    };
    el.addEventListener("pointermove", tilt);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      view.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      el.removeEventListener("pointermove", tilt);
      scene.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.Points) {
          obj.geometry.dispose();
          obj.material.dispose();
        }
      });
      cargo.dispose();
      renderer.dispose();
    };
  }, []);
  useEffect(() => motion.current?.(paused), [paused]);
  return <canvas className="ocean" aria-hidden ref={canvas} />;
}
