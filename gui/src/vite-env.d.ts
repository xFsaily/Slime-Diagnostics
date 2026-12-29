// eslint-disable-next-line spaced-comment
/// <reference types="vite/client" />

declare const __VERSION_TAG__: string;
declare const __SLIMEVR_BASE_VERSION__: string;

interface Window {
  readonly __ANDROID__:
    | {
        isThere: () => boolean;
      }
    | undefined;
}

declare module 'tailwind-gradient-mask-image';

declare module '*?modulePath' {
  const path: string;
  export default path;
}

declare module '*?asset' {
  const content: string;
  export default content;
}

declare module '*?asset&asarUnpack' {
  const content: string;
  export default content;
}
