import { ApproachGate, FingertipTracker, CheekPoseTracker, cameraFrame, cheekPoses, faceBounds } from './ar-engine.mjs?v=20261129-tzone1';
import { SkinCutPainter } from './ar-skin-cut.mjs?v=20261129-finger1';
import { bindTouchPatch, facePaths, faceTriangles, isSkinPoint, touchPose } from './ar-face-contact.mjs?v=20261213-mirror1';
import { createMirror } from './skin-mirror.mjs?v=20261213-mirror2';
import { loadARAsset, waitFor, abortError } from './ar-loader.mjs?v=20261206-face-core';

let visionLibrary;
// This build tracks face geometry without the optional expression classifier.
const FACE_MODEL = 'models/face_landmarker_core.task';
const COMPLETE_FACE_MODEL = 'models/face_landmarker.task';

/** Camera landmarks are processed locally; 2D proximity cannot verify physical contact. */
export async function startARMirror({
  video, stage, canvas, signal, cameraReady, retry = '', effects = true, markerSelection, journal,
  onApproach = () => {}, onStatus = () => {}, onLoad = () => {}, onReady = () => {},
  onTracking = () => {}, onCheeks = () => {}, onHandState = () => {}, onFallback = () => {}
}) {
  const loading = new AbortController(), cancel = () => loading.abort();
  signal?.addEventListener('abort',cancel,{once:true}); if(signal?.aborted)loading.abort();
  let faceTask, handTask, wasm, wasmURL = null, FaceLandmarker, HandLandmarker;
  let faceModel = FACE_MODEL;
  const closed=new WeakSet();
  function closeTask(task){if(task&&!closed.has(task)){closed.add(task);task.close();}}
  async function createTask(factory,label,taskSignal = loading.signal){
    if (taskSignal === loading.signal) onLoad({phase:'init',label});
    let rejected=false;
    const promise=Promise.resolve().then(factory);
    promise.then(task=>{if(rejected||taskSignal.aborted)closeTask(task);},()=>{});
    try{return await waitFor(promise,taskSignal,20000);}catch(error){rejected=true;throw error;}
  }
  const createFace = model => FaceLandmarker.createFromOptions(wasm, {
    baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
    runningMode: 'VIDEO', numFaces: 1, minFaceDetectionConfidence: .5,
    minFacePresenceConfidence: .5, minTrackingConfidence: .5,
    outputFaceBlendshapes: false, outputFacialTransformationMatrixes: false
  });
  try {
    onLoad({phase:'module',label:'脸颊识别'});
    const options = { signal: loading.signal, onLoad };
    const modelRequest = loadARAsset(faceModel, '面部轮廓', options);
    const engineRequest = (async () => {
      const suffix = retry ? '?retry=' + encodeURIComponent(retry) : '';
      const library = visionLibrary ?? await waitFor(import('./vendor/vision_bundle.mjs' + suffix), loading.signal, 15000, '识别组件加载超时，请重试');
      visionLibrary = library;
      ({ FaceLandmarker, HandLandmarker } = library);
      const fileset = await waitFor(library.FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href), loading.signal, 6000);
      if (!fileset.wasmBinaryPath) return { fileset };
      const filename = new URL(fileset.wasmBinaryPath).pathname.split('/').pop();
      return { fileset, binary: await loadARAsset('vendor/wasm/' + filename, '识别引擎', options) };
    })();
    const [model, { fileset, binary }] = await Promise.all([modelRequest, engineRequest, cameraReady]);
    wasm = fileset;
    if (binary) {
      wasmURL = URL.createObjectURL(new Blob([binary], { type: 'application/wasm' }));
      wasm = { ...fileset, wasmBinaryPath: wasmURL };
    }
    let activeModel = model;
    async function initializeFace(label) {
      try {
        return await createTask(() => createFace(activeModel), label);
      } catch (error) {
        if (faceModel !== FACE_MODEL || loading.signal.aborted ||
            !/model|bundle|blendshape/i.test(error.message)) throw error;
        // Keep the already loaded engine when only the smaller model is rejected.
        activeModel = await loadARAsset(COMPLETE_FACE_MODEL, '兼容面部轮廓', options);
        faceModel = COMPLETE_FACE_MODEL;
        return createTask(() => createFace(activeModel), label);
      }
    }
    try {
      faceTask = await initializeFace('脸颊识别');
    } catch (error) {
      // Some browsers can use the same-origin WASM but reject a Blob URL.
      if (!wasmURL || loading.signal.aborted || /超时|下载|校验|不完整|缺失/.test(error.message)) throw error;
      URL.revokeObjectURL(wasmURL);
      wasmURL = null;
      wasm = fileset;
      faceTask = await initializeFace('兼容识别引擎');
    }
    if(loading.signal.aborted)throw abortError();
  } catch (error) { loading.abort(); closeTask(faceTask); closeTask(handTask); if(wasmURL)URL.revokeObjectURL(wasmURL);signal?.removeEventListener('abort',cancel);throw error; }

  const ctx = canvas.getContext('2d'), gate = new ApproachGate(), tracker = new FingertipTracker();
  const markerGate = new ApproachGate({ holdMs:400, minFrames:3 });
  const cameraSample = document.createElement('canvas');
  const sampleContext = cameraSample.getContext('2d', { alpha: false });
  const cheeks = new CheekPoseTracker();
  const oval = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL.map(edge => edge.start);
  const triangles = faceTriangles(FaceLandmarker.FACE_LANDMARKS_TESSELATION);
  const observation = journal && createMirror(journal,triangles,oval);
  const skinCut = effects ? new SkinCutPainter() : null;
  const showGrid = new URLSearchParams(window.location.search).get('arGrid') === '1';
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const glow = document.createElement('div'); glow.className = 'ar-fingertip'; glow.hidden = true; glow.setAttribute('aria-hidden', 'true');
  if (effects) stage.append(glow);
  let stopped = false, frameId = 0, lastSampleAt = -Infinity, lastVideoTime = -1, hasSample = false;
  let lastHand = null, lastFaceAt = -Infinity, surface = null, contact = null, near = false, status = '';
  let ripples = [], trail = [], lastRipple = null, lastTrailAt = -Infinity;
  let faceFailed = false, faceLoading = false, tracking = '', handLoad;
  let geometry = { width: 0, height: 0, videoWidth: 0, videoHeight: 0 };
  let aimedRegion = null, needsRelease = false, releaseAt = null, lastPointFrame = -Infinity, lastSelection = null;

  function showAim(region, progress = 0) {
    if (aimedRegion !== null || region !== null) markerSelection?.onAim(region, progress);
    aimedRegion = region;
  }

  function clearAim() {
    markerGate.reset();
    showAim(null);
  }

  function pointAtMarker(tip, poses, now) {
    if (!markerSelection) return;
    if (!markerSelection.isAvailable() || (observation && !observation.canPoint())) {
      if (!needsRelease) { clearAim(); lastSelection = null; }
      needsRelease = true;
      releaseAt = null;
      return;
    }
    if (now !== lastSampleAt) {
      if (now - lastSampleAt > 250) clearAim();
      return;
    }
    // Dwell is based only on newly analyzed frames. A stalled stream cannot select a dot.
    if (now - lastPointFrame > 250) clearAim();
    lastPointFrame = now;
    let region = null;
    let distance = 24;
    if (tip) {
      for (const [key, pose] of Object.entries(poses)) {
        if (key === 'touch') continue;
        const gap = Math.hypot(tip.x - pose.x, tip.y - pose.y);
        if (gap <= distance) { region = key; distance = gap; }
      }
    }
    // A different target gets its own full dwell even when slow frames missed the gap.
    if (needsRelease && region && lastSelection && region !== lastSelection) {
      needsRelease = false;
      clearAim();
    }
    if (needsRelease) {
      if (region) releaseAt = null;
      else {
        releaseAt ??= now;
        if (now - releaseAt >= 160) needsRelease = false;
      }
      return;
    }
    if (markerGate.update(region, now)) {
      lastSelection = region;
      needsRelease = true;
      releaseAt = null;
      clearAim();
      markerSelection.onSelect(region);
      return;
    }
    showAim(region, markerGate.progress(now));
  }

  function disableHand() {
    handLoad?.abort();
    handLoad = null;
    closeTask(handTask);
    handTask = null;
    lastHand = null;
    gate.reset();
    clearAim();
    tracker.reset();
    glow.hidden = true;
    near = false;
    lastRipple = null;
    ripples = [];
    trail = [];
  }
  async function setHandEnabled(enabled) {
    if (!effects || stopped) return;
    if (!enabled) { disableHand(); onHandState('off'); return; }
    if (handTask || handLoad) return;
    const request = new AbortController();
    handLoad = request;
    onHandState('loading');
    try {
      const model = await loadARAsset('models/hand_landmarker.task', '手指模型', { signal: request.signal });
      const task = await createTask(() => HandLandmarker.createFromOptions(wasm, {
        baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
        runningMode: 'VIDEO', numHands: 1, minHandDetectionConfidence: .45,
        minHandPresenceConfidence: .45, minTrackingConfidence: .45
      }), '手指识别', request.signal);
      if (stopped || request.signal.aborted) { closeTask(task); return; }
      handTask = task;
      onHandState('ready');
    } catch (_) {
      if (!stopped && !request.signal.aborted) onHandState('failed');
    } finally {
      if (handLoad === request) handLoad = null;
    }
  }
  function reportFaceFailure() {
    faceFailed = true;
    onLoad({ phase: 'failed', label: '面部定位' });
  }
  async function prepareFace(){
    if (stopped || faceTask || faceLoading) return;
    faceLoading = true;
    faceFailed = false;
    try{
      const model = await loadARAsset(faceModel, '面部轮廓', { signal: loading.signal, onLoad });
      const task = await createTask(() => createFace(model), '面部定位');
      if(stopped){closeTask(task);return;}faceTask=task;onReady('face');onLoad({phase:'ready',label:'面部定位'});
    } catch (_) {
      if (!stopped) reportFaceFailure();
    } finally {
      faceLoading = false;
    }
  }

  function say(next) { if (next !== status) { status = next; onStatus(next); } }
  function position(point) {
    return { x: (1 - point.x) * geometry.width, y: point.y * geometry.height };
  }
  function refreshSurface(face, now) {
    const box = faceBounds(face);
    if (!box) { surface = null; return; }
    const { width, height } = geometry;
    const points = face.map(point => {
      const { x, y } = position(point);
      return [x, y, -point.z * width];
    });
    const faceWidth = box.width * width;
    const regions = cheekPoses(face, width, height, width, height);
    // The single T-zone target is above the brows, centered on the forehead.
    const upper = points[151], lower = points[9];
    if (upper && lower) {
      const x = .65 * upper[0] + .35 * lower[0];
      const y = .65 * upper[1] + .35 * lower[1];
      if (x >= 8 && x <= width - 8 && y >= 8 && y <= height - 8) regions.tzone = { x, y, width:faceWidth, facing:1 };
    }
    surface = { points, ...(effects ? facePaths(points, oval) : {}), width:faceWidth, height:box.height * height, regions };
    lastFaceAt = now;
  }
  function ripple(point, now) {
    if (reduced?.matches) return;
    ripples.push({ ...point, at: now }); ripples = ripples.slice(-10); lastRipple = { ...point, at: now };
  }
  function setNear(active) {
    if (!active) lastRipple = null;
    near = active;
  }
  function resizeCanvas() {
    const bounds = canvas.getBoundingClientRect();
    const { width, height } = bounds;
    const { videoWidth, videoHeight } = video;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (width <= 0 || height <= 0 || videoWidth <= 0 || videoHeight <= 0) return false;
    if (geometry.width !== width || geometry.height !== height || geometry.videoWidth !== videoWidth ||
        geometry.videoHeight !== videoHeight || geometry.dpr !== dpr) {
      geometry = { width, height, videoWidth, videoHeight, dpr };
      // Preserve native camera detail on small screens without upscaling the crop.
      const sampleScale = Math.min(videoWidth/width,videoHeight/height,640/Math.max(width,height));
      cameraSample.width = Math.max(1, Math.round(width * sampleScale));
      cameraSample.height = Math.max(1, Math.round(height * sampleScale));
      lastHand = surface = null;
      lastFaceAt = lastVideoTime = lastSampleAt = -Infinity;
      hasSample = false;
      cheeks.update({}, performance.now());
      tracker.reset();
      clearAim();
      setNear(false);
      ripples = [];
      trail = [];
    }
    const pixelsWide = Math.round(width * dpr), pixelsHigh = Math.round(height * dpr);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) { canvas.width = pixelsWide; canvas.height = pixelsHigh; }
    ctx.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
    return true;
  }
  function draw(now) {
    const { width, height, dpr } = geometry;
    ctx.clearRect(0, 0, width, height);
    if (hasSample) {
      ctx.save();
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(cameraSample, 0, 0, width, height);
      ctx.restore();
    }
    const found = now - lastFaceAt <= 180 && surface;
    if (!effects) {
      onCheeks(cheeks.update(found ? surface.regions : {}, now));
      return;
    }
    if (!found) { setNear(false); gate.update(null, now); }
    const show = observation?.draw(ctx,found,now) ?? true;
    const regions = found ? { ...surface.regions } : {};
    const attached = found && touchPose(contact, surface.points);
    if (attached) regions.touch = attached;
    const positions = cheeks.update(regions, now);
    const cut = onCheeks(positions);
    if (!show) { glow.hidden=true; clearAim(); return; }
    ctx.save();
    if (found && cut?.side === 'touch') ctx.clip(surface.skin, 'evenodd');
    skinCut.draw(ctx, positions, cut, now, dpr, reduced?.matches, showGrid);
    ctx.restore();
    if (found) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.globalAlpha = (observation?.analyzed ? .24 : .72) * (observation?.contour ?? 1);
      ctx.strokeStyle = '#e4fff0'; ctx.lineWidth = .72; ctx.stroke(surface.outline);
      ctx.restore();
    }
    const tip = tracker.sample(now);
    pointAtMarker(found && lastHand?.[8] ? tip : null, positions, now);
    if (tip && tip.x >= 0 && tip.x <= width && tip.y >= 0 && tip.y <= height) {
      glow.hidden = false; glow.style.transform = `translate3d(${tip.x - 15}px,${tip.y - 15}px,0)`; glow.classList.toggle('is-near', near && !!found);
      if (near && found) {
        if (!lastRipple || (now - lastRipple.at >= 130 && Math.hypot(tip.x - lastRipple.x, tip.y - lastRipple.y) >= 9)) ripple(tip, now);
      }
      if (!reduced?.matches && now - lastTrailAt >= 28) { trail.push({ ...tip, at: now }); lastTrailAt = now; }
    } else { glow.hidden = true; }
    trail = reduced?.matches ? [] : trail.filter(point => now - point.at < 260).slice(-12);
    trail.forEach(point => {
      const alpha = (1 - (now - point.at) / 260) * .6;
      ctx.beginPath(); ctx.arc(point.x, point.y, 1.5, 0, Math.PI * 2); ctx.fillStyle = `rgba(244,255,236,${alpha})`; ctx.fill();
    });
    ripples = reduced?.matches ? [] : ripples.filter(point => now - point.at < 520);
    for (const point of ripples) {
      const progress = (now - point.at) / 520;
      ctx.beginPath(); ctx.arc(point.x, point.y, 7 + progress * 32, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(243,255,222,${(1 - progress) * .8})`; ctx.lineWidth = 1.5; ctx.stroke();
      if (progress > .16) { ctx.beginPath(); ctx.arc(point.x, point.y, 5 + (progress - .16) * 24, 0, Math.PI * 2); ctx.strokeStyle = `rgba(220,250,226,${(1 - progress) * .5})`; ctx.stroke(); }
    }
  }
  function infer(now) {
    if (video.readyState < 2 || video.currentTime === lastVideoTime || now - lastSampleAt < 40) return;
    lastSampleAt = now;
    lastVideoTime = video.currentTime;
    const crop = cameraFrame(geometry.videoWidth, geometry.videoHeight, cameraSample.width, cameraSample.height);
    // Show the exact crop sent to both trackers. The only UI transform is a
    // horizontal mirror, so the landmarks no longer need a separate cover crop.
    sampleContext.drawImage(video, crop.left, crop.top, crop.width, crop.height);
    hasSample = true;
    if (faceTask) {
      try {
        refreshSurface(faceTask.detectForVideo(cameraSample, now).faceLandmarks[0], now);
      } catch (_) {
        closeTask(faceTask);
        faceTask = null;
        surface = null;
        reportFaceFailure();
      }
    }
    if (handTask) {
      try {
        lastHand = handTask.detectForVideo(cameraSample, now).landmarks[0] || null;
        if (lastHand?.[8]) tracker.update(position(lastHand[8]), now);
      } catch (_) {
        disableHand();
        onHandState('failed');
      }
    }
    const face = !!surface && now - lastFaceAt <= 180;
    observation?.infer(face ? {
      source:cameraSample, points:surface.points, outline:surface.outline,
      width:geometry.width, height:geometry.height, triangles, oval,
      hand:lastHand?.map(p=>[(1-p.x)*geometry.width,p.y*geometry.height])
    } : null,now);
    const hand = !!lastHand?.[8];
    const tracked = `${hand}:${face}`;
    if (tracking !== tracked) { tracking = tracked; onTracking({ hand, face }); }
    if (!effects) return;
    if (!face || !hand) {
      setNear(false); gate.update(null, now);
      say(!face ? (faceFailed ? '面部定位暂停，可以重试' : '请将脸对准镜头')
        : (handTask ? '把食指伸进镜头，靠近脸上的位置' : '轻点脸颊上的＋也可查看原理'));
      return;
    }
    const tip = position(lastHand[8]);
    setNear(tip.x >= 0 && tip.x <= geometry.width && tip.y >= 0 && tip.y <= geometry.height && isSkinPoint(tip, surface.points, oval));
    if (!near) { gate.update(null, now); say('指尖已识别，靠近脸部轮廓内试试'); return; }
    const relative = { x: (tip.x - surface.points[1][0]) / surface.width, y: (tip.y - surface.points[1][1]) / surface.height };
    say('指尖触发，光圈跟随触点');
    if (!gate.update('skin', now, relative)) return;
    ripple(tip, now);
    onApproach(() => {
      const binding = bindTouchPatch(tip, surface.points, triangles, surface.width, surface.height);
      const attached = touchPose(binding, surface.points);
      if (attached) contact = binding;
      return attached;
    });
  }
  function loop(now) {
    if (stopped) return;
    try { if (resizeCanvas()) { infer(now); draw(now); } }
    catch (_) { say('实时识别暂停，仍可轻点画面查看动画'); stop(); onFallback(); return; }
    frameId = requestAnimationFrame(loop);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    observation?.stop();
    loading.abort();
    disableHand();
    cancelAnimationFrame(frameId);
    glow.remove();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    closeTask(faceTask);
    if (wasmURL) URL.revokeObjectURL(wasmURL);
    signal?.removeEventListener('abort', cancel);
    onCheeks({});
  }
  onReady('face');
  say('请将脸对准镜头');
  frameId = requestAnimationFrame(loop);
  return { stop, retryFace: prepareFace, setHandEnabled };
}
