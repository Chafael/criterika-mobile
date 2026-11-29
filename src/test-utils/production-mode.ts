// Import first in a test file to load the modules as a production build does.
(globalThis as { __DEV__?: boolean }).__DEV__ = false;
