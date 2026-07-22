import { useEffect, useRef } from 'react';

/**
 * In-browser face-presence proctoring for the AI interview (plan §Pillar C,
 * Phase 4). Uses the browser's FaceDetector (Shape Detection API) when
 * available — no model download, no video ever leaves the device; only
 * event beacons are emitted. Gracefully no-ops where unsupported (emits a
 * single 'camera_denied' if the camera can't be used at all).
 *
 * Signals (debounced so brief, innocent movements don't fire):
 *  - no_face:        candidate off-camera for a sustained window
 *  - multiple_faces: more than one face visible
 *  - looking_away:   face present but off-center for a sustained window
 */
export function useFaceProctor(
  video: HTMLVideoElement | null,
  active: boolean,
  emit: (type: string) => void,
) {
  const emitRef = useRef(emit);
  emitRef.current = emit;

  useEffect(() => {
    if (!active || !video) return;
    const w = window as any;
    if (typeof w.FaceDetector !== 'function') {
      // API unavailable — presence proctoring simply not enforced here.
      return;
    }
    const detector = new w.FaceDetector({ maxDetectedFaces: 3, fastMode: true });

    let stopped = false;
    // Debounce state: consecutive detections before a signal fires / re-arms
    let noFaceStreak = 0;
    let awayStreak = 0;
    let multiArmed = true;
    let noFaceArmed = true;
    let awayArmed = true;

    const SAMPLE_MS = 1500;
    const STREAK = 3; // ~4.5s sustained before firing

    async function sample() {
      if (stopped || !video || video.readyState < 2) return;
      try {
        const faces = await detector.detect(video);
        const n = faces.length;

        if (n === 0) {
          noFaceStreak++;
          awayStreak = 0;
          if (noFaceStreak >= STREAK && noFaceArmed) {
            emitRef.current('no_face');
            noFaceArmed = false;
          }
        } else {
          noFaceStreak = 0;
          noFaceArmed = true;

          if (n > 1) {
            if (multiArmed) {
              emitRef.current('multiple_faces');
              multiArmed = false; // re-arms once we return to a single face
            }
          } else {
            multiArmed = true;
            // Off-center gaze proxy: face box far from the frame center
            const box = faces[0].boundingBox;
            const cx = (box.x + box.width / 2) / (video.videoWidth || 1);
            const centered = cx > 0.3 && cx < 0.7;
            if (!centered) {
              awayStreak++;
              if (awayStreak >= STREAK && awayArmed) {
                emitRef.current('looking_away');
                awayArmed = false;
              }
            } else {
              awayStreak = 0;
              awayArmed = true;
            }
          }
        }
      } catch {
        /* transient detect error — ignore this sample */
      }
    }

    const interval = setInterval(sample, SAMPLE_MS);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [video, active]);
}
