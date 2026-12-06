/**
 * Registered Manus Storage asset manifest for Oculus Bloc.
 * Every runtime model, Mirelo audio file, and branding image is referenced via its exact
 * registered `/manus-storage/public/game/sha256/...` address from `assets.lock.json`.
 */
export const SHARE_ASSETS = {
  favicon: '/manus-storage/public/game/sha256/9a1ed9718603c9173d261c7a3202113353f487219328e1dd81b3fc593656e9fc.png',
  og: '/manus-storage/public/game/sha256/e4458c122faa22ecc5941350256999ed60a386898224033835096c6761714c89.png',
} as const

export const MODEL_ASSETS = {
  leverConsole: '/manus-storage/public/game/sha256/9bae4f32909d0a2115833f76f3c6b5036bff3df10bed7f0c9c25a2f40fe0945f.glb',
  brutalistRobot: '/manus-storage/public/game/sha256/ad1fa83dd8836c50f9252c2181c3e1fec01b61763edda6865cceaca869a214ed.glb',
  industrialTurbine: '/manus-storage/public/game/sha256/4bf26abee1b81fd38163fc503f8d648bed0bfdb0661f8953e83843f3cbc0d2a5.glb',
  ocularPylon: '/manus-storage/public/game/sha256/8c5d7f37e6f922a957ac8b7065d323e75fff1cbd6b9b591e382e0d00ff7134ba.glb',
  ministryMonolith: '/manus-storage/public/game/sha256/327300fc524af03007340ce5d381a1574512951427db44cfce258426ebbca769.glb',
} as const

export const AUDIO_ASSETS = {
  ambientMaze: '/manus-storage/public/game/sha256/b3885e9dda3b58b5600620c8f580a4bb59fcb6346508b461566794d239b445d6.mp3',
  ambientBarren: '/manus-storage/public/game/sha256/21e3217d248946f7ad6ad8c645736ca00f117d3c2063ade51afc2ed5fe779a11.mp3',
  footstepConcrete: '/manus-storage/public/game/sha256/ce5b5702029b8e4d33d635ebe88f30dd9df3ebd2887643b4971dddcd72204012.mp3',
  footstepGravel: '/manus-storage/public/game/sha256/36de0ea9384d86b88d65cf23194396990ef23b0c8f95010f0824a927a6853b3c.mp3',
  leverPull: '/manus-storage/public/game/sha256/7535ac99f4aa8d2c78b3c93e4789d9274cd2f1b976584c38db3a071daa0f8122.mp3',
  blastDoorOpen: '/manus-storage/public/game/sha256/030e35aefeedadc3432b0171d881fad39658279dbec6714ae78e9dc3a86934c3.mp3',
  ocularLock: '/manus-storage/public/game/sha256/666e8a6559dbd7e86c1422de544e302c84f901d46db6488f4b6472917a3508ed.mp3',
  puzzleComplete: '/manus-storage/public/game/sha256/d0fcb23c625e8f792f58aabde721b7c79784692a5f956929582cd83a53b10264.mp3',
  winkTrigger: '/manus-storage/public/game/sha256/617c6c4ec13a503b8eaf817bfd41c8f21f315ade3ec67d8a2a92a05d0b2b6697.mp3',
} as const

export type AudioCue = keyof typeof AUDIO_ASSETS
export type ModelKey = keyof typeof MODEL_ASSETS

/**
 * Staged loading partition:
 * - `initial`: required for Title + Level 01 Officine Intake (lever console, brutalist robot, turbine + interior audio).
 * - `deferred`: prefetched in background with bounded concurrency for Levels 03–04.
 */
export const STAGED_ASSETS = {
  initialModels: ['leverConsole', 'brutalistRobot', 'industrialTurbine'] as const satisfies readonly ModelKey[],
  deferredModels: ['ocularPylon', 'ministryMonolith'] as const satisfies readonly ModelKey[],
  initialAudio: ['ambientMaze', 'footstepConcrete', 'leverPull', 'blastDoorOpen', 'winkTrigger', 'ocularLock'] as const satisfies readonly AudioCue[],
  deferredAudio: ['ambientBarren', 'footstepGravel', 'puzzleComplete'] as const satisfies readonly AudioCue[],
} as const
