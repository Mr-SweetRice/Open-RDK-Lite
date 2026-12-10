import { useEffect, useRef, useState } from "react";
import type { Block, Blocks } from "./model";

type Frame = {
  delay: number;
  changes: [string, Block | undefined][];
};
type Recording = {
  initial: Blocks;
  frames: Frame[];
};
type Capture = Recording & {
  previous: Blocks;
  lastChange: number;
};

export function useModelTimelapse(active: boolean) {
  const draft = useRef<Capture | null>(null);
  const [recording, setRecording] = useState(false);
  const [recorded, setRecorded] = useState(0);
  const [clip, setClip] = useState<Recording | null>(null);
  const [preview, setPreview] = useState<Blocks | null>(null);
  const [playing, setPlaying] = useState(false);
  const [emptyTake, setEmptyTake] = useState(false);

  const startRecording = (blocks: Blocks) => {
    draft.current = {
      initial: blocks,
      previous: blocks,
      frames: [],
      lastChange: performance.now(),
    };
    setRecorded(0);
    setEmptyTake(false);
    setRecording(true);
  };
  const record = (blocks: Blocks) => {
    const capture = draft.current;
    if (!capture || capture.previous === blocks) return;
    const changes: Frame["changes"] = [];
    for (const [id, block] of blocks) {
      if (capture.previous.get(id) !== block) changes.push([id, block]);
    }
    for (const id of capture.previous.keys()) {
      if (!blocks.has(id)) changes.push([id, undefined]);
    }
    capture.previous = blocks;
    if (!changes.length) return;
    const now = performance.now();
    capture.frames.push({
      delay: Math.max(45, Math.min(600, (now - capture.lastChange) / 8)),
      changes,
    });
    capture.lastChange = now;
    setRecorded(capture.frames.length);
  };
  const stopRecording = () => {
    const capture = draft.current;
    if (!capture) return;
    draft.current = null;
    setRecording(false);
    if (capture.frames.length) {
      setClip({ initial: capture.initial, frames: capture.frames });
    } else {
      setEmptyTake(true);
    }
  };
  const startPlayback = () => {
    if (!clip || draft.current) return;
    setPreview(clip.initial);
    setPlaying(true);
  };
  const stopPlayback = () => {
    setPlaying(false);
    setPreview(null);
  };

  useEffect(() => {
    if (!active) {
      setPlaying(false);
      setPreview(null);
    }
  }, [active]);

  useEffect(() => {
    if (!active || !playing || !clip) return;
    let timer: number;
    let snapshot = clip.initial;
    let index = 0;
    const advance = () => {
      if (index === clip.frames.length) {
        index = 0;
        snapshot = clip.initial;
        setPreview(snapshot);
        timer = window.setTimeout(advance, 350);
        return;
      }
      const frame = clip.frames[index++];
      snapshot = new Map(snapshot);
      for (const [id, block] of frame.changes) {
        if (block) snapshot.set(id, block);
        else snapshot.delete(id);
      }
      setPreview(snapshot);
      timer = window.setTimeout(advance, clip.frames[index]?.delay ?? 950);
    };
    timer = window.setTimeout(advance, 350);
    return () => window.clearTimeout(timer);
  }, [active, playing, clip]);

  return {
    record,
    recording,
    recorded,
    startRecording,
    stopRecording,
    playing,
    preview: playing ? preview : null,
    startPlayback,
    stopPlayback,
    hasRecording: clip !== null,
    total: clip?.frames.length ?? 0,
    emptyTake,
  };
}
