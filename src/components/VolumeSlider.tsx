import { SliderField, gamepadSliderClasses } from '@decky/ui';
import type { SliderFieldProps } from '@decky/ui';
import { call } from '@decky/api';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FaVolumeUp } from 'react-icons/fa';
import { setAudioVolume, getAudioElement, getIsCastConnected, getAudioVolume, addVolumeListener } from '../services/audioManager';

// Module-level cache — survives tab switches (component remounts)
const VOLUME_STORAGE_KEY = 'ytm-volume-v1';
const loadStoredVolume = (): number | null => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(VOLUME_STORAGE_KEY) : null;
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? Math.round(parsed) : null;
  } catch {
    return null;
  }
};
let cachedVolume: number | null = loadStoredVolume();

function splitCssClasses(raw?: unknown): string[] {
  return typeof raw === 'string'
    ? raw.trim().split(/\s+/).filter(Boolean)
    : [];
}

function escapeCssIdent(ident: string): string {
  let out = '';
  for (let i = 0; i < ident.length; i++) {
    const ch = ident[i];
    const code = ident.charCodeAt(i);
    if (code === 0) {
      out += '\uFFFD';
    } else if (
      (code >= 0x01 && code <= 0x1f) ||
      code === 0x7f ||
      (i === 0 && code >= 0x30 && code <= 0x39) ||
      (i === 1 && code >= 0x30 && code <= 0x39 && ident.charCodeAt(0) === 0x2d)
    ) {
      out += `\\${code.toString(16)} `;
    } else if (i === 0 && ident.length === 1 && code === 0x2d) {
      out += `\\${ch}`;
    } else if (i === 1 && code === 0x2d && ident.charCodeAt(0) === 0x2d) {
      out += `\\${ch}`;
    } else if (
      code >= 0x80 ||
      code === 0x2d ||
      code === 0x5f ||
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a)
    ) {
      out += ch;
    } else {
      out += `\\${ch}`;
    }
  }
  return out;
}

// Keep Decky's SliderField so left/right on the gamepad changes the value.
// The wrapper only removes the stock Quick Access minimum width and padding.
export const PaddedSlider = (props: SliderFieldProps) => {
  const ref = useRef<HTMLDivElement>(null);
  // SteamOS 3.9.10+ dropped gamepadSliderClasses.SliderTrack and returns
  // space-separated multi-class strings for SliderHandle / SliderHandleContainer.
  const sliderClasses = gamepadSliderClasses as Record<string, string | undefined> | undefined;
  const trackClasses = splitCssClasses(sliderClasses?.SliderTrack).map(escapeCssIdent);
  const handleClasses = splitCssClasses(sliderClasses?.SliderHandle).map(escapeCssIdent);
  const handleContainerClasses = splitCssClasses(sliderClasses?.SliderHandleContainer).map(escapeCssIdent);
  const trackSelectors = [
    '.ytm-compact-slider',
    '.ytm-compact-slider *',
    ...trackClasses.map(cls => `.ytm-compact-slider .${cls}`),
  ].join(',');
  const handles = [
    ...handleClasses.map(cls => `.ytm-player-view .ytm-compact-slider .${cls}`),
    ...handleContainerClasses.map(cls => `.ytm-player-view .ytm-compact-slider .${cls} > *`),
    ...trackClasses.map(cls => `.ytm-player-view .ytm-compact-slider .${cls}::after`),
  ].join(',');
  useEffect(() => {
    if (!ref.current) return;
    const firstChild = ref.current.lastElementChild as HTMLElement | null;
    if (firstChild) {
      firstChild.style.paddingLeft = '14px';
      firstChild.style.paddingRight = '14px';
      firstChild.style.paddingTop = '2px';
      firstChild.style.paddingBottom = '2px';
      firstChild.style.marginBottom = '0';
      firstChild.style.borderBottom = 'none';
    }
    ref.current.querySelectorAll<HTMLElement>('*').forEach((el) => {
      if (parseFloat(window.getComputedStyle(el).minWidth) >= 270) el.style.minWidth = '0';
    });
  }, []);
  return <div ref={ref} className="ytm-compact-slider" style={{ width:'100%', minWidth:0, maxWidth:'100%', borderRadius:8 }}>
    <style>{`${trackSelectors} { --left-track-color:rgb(var(--ytm-cover-accent,78,108,132)) !important; --colored-toggles-main-color:rgb(var(--ytm-cover-accent,78,108,132)) !important; }`}</style>
    {handles && <style>{`${handles} { background:var(--ytm-detail-color,rgb(198,210,223)) !important; border-color:var(--ytm-detail-color,rgb(198,210,223)) !important; }`}</style>}
    <SliderField {...props} />
  </div>;
};

export const VolumeSlider = () => {
  const [displayVolume, setDisplayVolume] = useState<number>(() =>
    getIsCastConnected() ? getAudioVolume() : (cachedVolume ?? getAudioVolume())
  );
  const apiDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fetch volume from backend on mount (if no cached value)
  useEffect(() => {
    if (getIsCastConnected() || cachedVolume !== null) return;
    let alive = true;
    void (async () => {
      try {
        const result = await call<[], { volume: number }>('get_volume');
        if (!alive || getIsCastConnected()) return;
        const vol = Math.round(result.volume);
        cachedVolume = vol;
        setDisplayVolume(vol);
        setAudioVolume(vol); // sync <audio> element
      } catch (e) {
        console.error('[YTM] Failed to fetch volume:', e);
      }
    })();
    return () => { alive = false; };
  }, []);
  useEffect(() => addVolumeListener(value => {
    if (apiDebounceRef.current) { clearTimeout(apiDebounceRef.current); apiDebounceRef.current = null; }
    setDisplayVolume(value);
    if (!getIsCastConnected()) cachedVolume = value;
  }), []);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (apiDebounceRef.current) clearTimeout(apiDebounceRef.current);
    };
  }, []);

  const handleChange = useCallback((val: number) => {
    setDisplayVolume(val);
    cachedVolume = val;

    // Set <audio> volume immediately for instant response
    const audio = getAudioElement();
    if (audio) { audio.volume = Math.max(0, Math.min(1, val / 100)); audio.muted = false; }

    // Debounce the backend + PulseAudio call
    if (apiDebounceRef.current) clearTimeout(apiDebounceRef.current);
    apiDebounceRef.current = setTimeout(() => {
      void setAudioVolume(val);
    }, 300);
  }, []);

  return (
    <PaddedSlider
      icon={<FaVolumeUp size={18} />}
      value={displayVolume}
      min={0}
      max={100}
      step={1}
      onChange={handleChange}
      showValue={false}
    />
  );
};
