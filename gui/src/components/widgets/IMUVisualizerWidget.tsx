import { useEffect, useRef, useState } from 'react';
import { TrackerDataT } from 'solarxr-protocol';
import { Typography } from '@/components/commons/Typography';
import { TrackerRotationReadout } from '@/components/tracker/TrackerReadout';
import {
  AmbientLight,
  ArrowHelper,
  AxesHelper,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SpotLight,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { Button } from '@/components/commons/Button';
import { QuatObject } from '@/maths/quaternion';
import { useLocalization } from '@fluent/react';
import { Vector3Object, Vector3FromVec3fT } from '@/maths/vector3';
import { ErrorBoundary } from 'react-error-boundary';

const GROUND_COLOR = '#4444aa';
const MODEL_SCALE = 6.5;
const CANVAS_HEIGHT = 200;
const IDENTITY_ROTATION = { x: 0, y: 0, z: 0, w: 1 };
const ZERO_VECTOR = { x: 0, y: 0, z: 0 };

// Three.js context - isolated from React
type IMUVisualizerContext = {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  trackerGroup: Group;
  accelArrow: ArrowHelper;
  magArrow: ArrowHelper;
  animationId: number | null;
  update: (quat: QuatObject, vec: Vector3Object, mag: Vector3Object) => void;
  dispose: () => void;
};

async function initializeIMUVisualizer(
  canvas: HTMLCanvasElement,
  modelPath: string
): Promise<IMUVisualizerContext> {
  const scene = new Scene();

  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  camera.position.set(0, 0, 7);

  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  const resize = () => {
    const width = Math.max(canvas.clientWidth, 1);
    camera.aspect = width / CANVAS_HEIGHT;
    camera.updateProjectionMatrix();
    renderer.setSize(width, CANVAS_HEIGHT, false);
  };
  resize();

  const ambientLight = new AmbientLight(0xffffff, 0.5 * Math.PI);
  scene.add(ambientLight);

  const spotLight = new SpotLight(0xffffff, 4000);
  spotLight.position.set(20, 20, 20);
  spotLight.angle = 0.09;
  spotLight.penumbra = 1;
  scene.add(spotLight);

  const trackerGroup = new Group();
  scene.add(trackerGroup);

  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(modelPath).catch((error) => {
    renderer.dispose();
    throw error;
  });
  const modelGroup = new Group();
  modelGroup.scale.setScalar(MODEL_SCALE);
  modelGroup.rotation.x = Math.PI / 2;
  modelGroup.add(gltf.scene);
  trackerGroup.add(modelGroup);

  const axesHelper = new AxesHelper(10);
  trackerGroup.add(axesHelper);

  const accelArrow = new ArrowHelper(
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 0),
    1,
    0xffff00
  );
  scene.add(accelArrow);

  const magArrow = new ArrowHelper(
    new Vector3(0, 1, 0),
    new Vector3(0, 0, 0),
    1,
    Color.NAMES.aqua
  );
  scene.add(magArrow);

  const groundGeometry = new PlaneGeometry(50, 50, 10, 10);
  const groundMaterial = new MeshBasicMaterial({
    wireframe: true,
    color: GROUND_COLOR,
    transparent: true,
    opacity: 0.2,
    side: DoubleSide,
  });
  const ground = new Mesh(groundGeometry, groundMaterial);
  ground.position.set(0, -3, 0);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  let animationId: number | null = null;
  const animate = () => {
    animationId = requestAnimationFrame(animate);
    renderer.render(scene, camera);
  };
  animate();

  const update = (quat: QuatObject, vec: Vector3Object, mag: Vector3Object) => {
    trackerGroup.quaternion.set(quat.x, quat.y, quat.z, quat.w);

    const accelVec = Vector3FromVec3fT(vec);
    const accelLength = accelVec.length();
    if (accelLength > 0) {
      accelArrow.setDirection(accelVec.normalize());
      accelArrow.setLength(Math.sqrt(accelLength) * 2);
    }

    const magVec = Vector3FromVec3fT(mag);
    const magLen = magVec.length();
    const magMag = Math.sqrt(magLen / 100);
    if (magLen > 0) {
      if (magArrow.parent === null) scene.add(magArrow);

      const magDir = magVec.clone().normalize();
      magArrow.position.copy(magDir.clone().multiplyScalar(-magMag));
      magArrow.setDirection(magDir);
      magArrow.setLength(2 * magMag);
    } else {
      magArrow.removeFromParent();
    }
  };

  const dispose = () => {
    observer.disconnect();
    if (animationId !== null) {
      cancelAnimationFrame(animationId);
    }
    renderer.dispose();
    groundGeometry.dispose();
    groundMaterial.dispose();
    axesHelper.dispose();
    gltf.scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];
      for (const material of materials) {
        if (material instanceof MeshStandardMaterial) material.map?.dispose();
        material.dispose();
      }
    });
    scene.clear();
  };

  return {
    scene,
    camera,
    renderer,
    trackerGroup,
    accelArrow,
    magArrow,
    animationId,
    update,
    dispose,
  };
}

function IMUVisualizerCanvas({
  quat,
  vec,
  mag,
  model,
}: {
  quat: QuatObject;
  vec: Vector3Object;
  mag: Vector3Object;
  model: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const contextRef = useRef<IMUVisualizerContext | null>(null);
  const latestFrame = useRef({ quat, vec, mag });
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;

    let mounted = true;

    initializeIMUVisualizer(canvasRef.current, model)
      .then((ctx) => {
        if (mounted) {
          contextRef.current = ctx;
          const frame = latestFrame.current;
          ctx.update(frame.quat, frame.vec, frame.mag);
        } else {
          ctx.dispose();
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err);
        }
      });

    return () => {
      mounted = false;
      contextRef.current?.dispose();
      contextRef.current = null;
    };
  }, [model]);

  useEffect(() => {
    latestFrame.current = { quat, vec, mag };
    contextRef.current?.update(quat, vec, mag);
  }, [quat, vec, mag]);

  if (error) {
    throw error;
  }

  return (
    <canvas
      ref={canvasRef}
      className="block"
      style={{
        width: '100%',
        height: CANVAS_HEIGHT,
        background: 'transparent',
      }}
    />
  );
}

export function IMUModelPreview({ tracker }: { tracker: TrackerDataT }) {
  const model =
    (tracker.trackerId?.trackerNum ?? 0) > 0
      ? '/models/extension.gltf'
      : '/models/tracker.gltf';

  return (
    <ErrorBoundary
      fallback={<Typography textAlign="text-center" id="tips-failed_webgl" />}
    >
      <IMUVisualizerCanvas
        quat={
          tracker.rotationIdentityAdjusted ??
          tracker.rotation ??
          IDENTITY_ROTATION
        }
        vec={
          tracker.linearAcceleration ?? tracker.rawAcceleration ?? ZERO_VECTOR
        }
        mag={tracker.rawMagneticVector ?? ZERO_VECTOR}
        model={model}
      />
    </ErrorBoundary>
  );
}

export function IMUVisualizerWidget({ tracker }: { tracker: TrackerDataT }) {
  const { l10n } = useLocalization();
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const state = localStorage.getItem('modelPreview');
    if (state) setEnabled(state === 'true');
  }, []);

  return (
    <div className="bg-background-70 flex flex-col p-3 rounded-lg gap-2">
      <Typography variant="section-title">
        {l10n.getString('widget-imu_visualizer')}
      </Typography>

      <TrackerRotationReadout tracker={tracker} />

      {!enabled && (
        <Button
          variant="secondary"
          onClick={() => {
            setEnabled(true);
            localStorage.setItem('modelPreview', 'true');
          }}
        >
          {l10n.getString('widget-imu_visualizer-preview')}
        </Button>
      )}
      {enabled && (
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setEnabled(false);
              localStorage.setItem('modelPreview', 'false');
            }}
          >
            {l10n.getString('widget-imu_visualizer-hide')}
          </Button>
          <IMUModelPreview tracker={tracker} />
        </>
      )}
    </div>
  );
}
