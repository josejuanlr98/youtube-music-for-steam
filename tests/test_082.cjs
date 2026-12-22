const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(file, modules = {}) {
  const exports = {};
  const transpiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  vm.runInNewContext(transpiled, {
    exports,
    require: (name) => modules[name] || {},
    console,
  });
  return exports;
}

// 1. SteamOS 3.9.10 (build 20261217.1) regression:
//    - gamepadSliderClasses.SliderTrack is undefined
//    - SliderHandle and SliderHandleContainer contain space-separated multi-class strings
const steam3910Sliders = loadTs('src/components/VolumeSlider.tsx', {
  'react/jsx-runtime': {
    jsx: (type, props) => ({ type, props }),
    jsxs: (type, props) => ({ type, props }),
  },
  react: {
    useRef: () => ({ current: null }),
    useEffect() {},
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useCallback: (fn) => fn,
  },
  '@decky/ui': {
    SliderField: 'slider',
    gamepadSliderClasses: {
      WithDefaultValue: 'v-Z71UJwoeE- nkkrIPE8sMg-',
      SliderControl: 'HsioiS8tolM- KNxX-kGdm9o-',
      SliderTrackDark: '_064mqllehJ0- qEzDRyeQf4Y-',
      SliderHandleContainer: '_0-HS3A7ajm4- -u9-WvCqWdQ-',
      SliderHandle: '_1MCEBwX9aDk- IbP2BX0EgtE-',
    },
  },
});

const rendered3910 = steam3910Sliders.PaddedSlider({ value: 42, min: 0, max: 100 });
const styles3910 = rendered3910.props.children
  .filter((node) => node?.type === 'style')
  .map((node) => node.props.children)
  .join('\n');

assert(!styles3910.includes('undefined'), 'missing SliderTrack must never emit .undefined selector');
assert.match(
  styles3910,
  /\.ytm-compact-slider,\.ytm-compact-slider \* \{ --left-track-color:rgb\(var\(--ytm-cover-accent,78,108,132\)\) !important;/,
  'track fill overrides hashed child track element even when SliderTrack is absent'
);
assert.match(
  styles3910,
  /\.ytm-player-view \.ytm-compact-slider \._1MCEBwX9aDk-,/,
  'first class in multi-class SliderHandle gets its own valid class selector'
);
assert.match(
  styles3910,
  /\.ytm-player-view \.ytm-compact-slider \.IbP2BX0EgtE-/,
  'second class in multi-class SliderHandle gets its own dot-prefixed class selector'
);
assert.match(
  styles3910,
  /\.ytm-player-view \.ytm-compact-slider \.-u9-WvCqWdQ- > \*/,
  'SliderHandleContainer child fallback selector is included and valid'
);

// 2. Leading-digit / double-hyphen CSS module tokens must be escaped so CSS parser never drops the rule
const trickySliders = loadTs('src/components/VolumeSlider.tsx', {
  'react/jsx-runtime': {
    jsx: (type, props) => ({ type, props }),
    jsxs: (type, props) => ({ type, props }),
  },
  react: {
    useRef: () => ({ current: null }),
    useEffect() {},
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useCallback: (fn) => fn,
  },
  '@decky/ui': {
    SliderField: 'slider',
    gamepadSliderClasses: {
      SliderHandle: '9lead -4dash --double',
    },
  },
});
const trickyStyles = trickySliders.PaddedSlider({ value: 10, min: 0, max: 100 }).props.children
  .filter((node) => node?.type === 'style')
  .map((node) => node.props.children)
  .join('\n');
assert(trickyStyles.includes('.\\39 lead'), 'leading digit class is escaped');
assert(trickyStyles.includes('.-\\34 dash'), 'leading hyphen+digit class is escaped');
assert(trickyStyles.includes('.-\\-double'), 'leading double-hyphen class is escaped');

console.log('PASS v0.8.2 SteamOS 3.9.10+ multi-class & trackless slider styling regressions');
