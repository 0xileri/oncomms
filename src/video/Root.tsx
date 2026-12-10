import React from 'react';
import { Composition, type CalculateMetadataFunction } from 'remotion';
import type { ClipData } from '../core/clip-types';
import { Clip, FPS, type ClipProps } from './Clip';

// Stands in until the real clip is passed as input props.
const PLACEHOLDER: ClipData = {
  id: 'placeholder',
  token: { symbol: 'TOKEN', address: '' },
  counterSymbol: 'SOL',
  pool: { address: '', name: 'TOKEN / SOL', dex: '' },
  window: { from: 0, to: 60 },
  barSeconds: 60,
  bars: [{ t: 0, o: 1, h: 1, l: 1, c: 1, buyers: 0, sellers: 0, buyUsd: 0, sellUsd: 0 }],
  lines: [],
  audio: '',
  durationSeconds: 5,
  hashes: { record: '', events: '' },
  source: '',
};

const calculateMetadata: CalculateMetadataFunction<ClipProps> = ({ props }) => ({
  durationInFrames: Math.max(1, Math.ceil(props.clip.durationSeconds * FPS)),
});

export const Root: React.FC = () => (
  <>
    <Composition
      id="ClipPortrait"
      component={Clip}
      width={1080}
      height={1920}
      fps={FPS}
      durationInFrames={150}
      defaultProps={{ clip: PLACEHOLDER }}
      calculateMetadata={calculateMetadata}
    />
    <Composition
      id="ClipLandscape"
      component={Clip}
      width={1920}
      height={1080}
      fps={FPS}
      durationInFrames={150}
      defaultProps={{ clip: PLACEHOLDER }}
      calculateMetadata={calculateMetadata}
    />
  </>
);
