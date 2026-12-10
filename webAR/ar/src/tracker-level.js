export function useTrackingLevel(controller, trackingDataList, level = 0) {
  const tracker = controller?.tracker;
  if (!tracker || typeof tracker._prebuild !== 'function' || !Array.isArray(tracker.trackingKeyframeList) || !Array.isArray(trackingDataList)) return null;
  const frames = trackingDataList.map(list => list?.[level]);
  if (!frames.length || frames.some(frame => !frame?.points?.length || !frame.data)) return null;
  if (tracker.trackingKeyframeList.every((frame, i) => frame === frames[i])) return level;
  const most = Math.max(...frames.map(frame => frame.points.length));
  const dispose = tensor => { try { tensor?.dispose?.(); } catch { /* already released */ } };
  frames.forEach((frame, i) => {
    const built = tracker._prebuild(frame, most);
    dispose(tracker.featurePointsListT?.[i]); dispose(tracker.imagePixelsListT?.[i]); dispose(tracker.imagePropertiesListT?.[i]);
    tracker.featurePointsListT[i] = built.featurePoints;
    tracker.imagePixelsListT[i] = built.imagePixels;
    tracker.imagePropertiesListT[i] = built.imageProperties;
    tracker.trackingKeyframeList[i] = frame;
  });
  // the other targets' tensors were padded to the old maximum: rebuild them all to the new one (done above for every target)
  return level;
}
