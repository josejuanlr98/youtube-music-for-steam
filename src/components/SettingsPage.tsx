import { ButtonItem, TextField, DialogButton, Focusable, SidebarNavigation } from '@decky/ui';
import { call } from '@decky/api';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiGetNetwork, apiTrustNetwork, apiUntrustNetwork } from '../services/audioManager';
import { loadNotificationSettings, saveNotificationSettings, type NotificationSettings } from '../services/notifications';
import { ThemeScope } from './ThemeScope';
import { MdCookie, MdPublic, MdTranslate } from 'react-icons/md';
import { SiFirefoxbrowser, SiZenbrowser, SiLibrewolf, SiFloorp } from 'react-icons/si';
import { languageOptions, useI18n, type Language, type TranslationLanguage } from '../services/i18n';
import { returnBrowseToPlayer } from '../services/browseNavigation';
const SettingsToggle = ({label, description, checked, disabled, onChange, icon}: {
  label:string; icon?:ReactNode; description?:string; checked:boolean; disabled?:boolean; onChange:(value:boolean) => void;
}) => <DialogButton className="ytm-settings-toggle" aria-label={`${label}: ${checked ? '✓' : '○'}`} aria-pressed={checked}
  disabled={disabled} onClick={() => onChange(!checked)}
  style={{width:'100%',minWidth:0,height:'auto',padding:'14px 16px',display:'flex',alignItems:'center',gap:20,textAlign:'left',marginBottom:8}}>
  <span style={{flex:1,minWidth:0}}><span style={{display:'flex',alignItems:'center',gap:8,fontSize:14,fontWeight:600}}>{icon}<span>{label}</span></span>
    {description && <span style={{display:'block',fontSize:12,lineHeight:1.5,opacity:.72,marginTop:4}}>{description}</span>}
  </span>
  <span aria-hidden="true" className="ytm-switch" data-checked={checked}><span /></span>
</DialogButton>;
const NotificationsContent = () => {
  const { t } = useI18n();
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const load = () => { setError(''); void loadNotificationSettings().then(setSettings).catch(() => setError('Could not load preferences. Please retry.')); };
  useEffect(load, []);
  const update = async (key: keyof NotificationSettings, value: boolean) => {
    if (!settings || saving) return;
    setSaving(true); setError('');
    try { setSettings(await saveNotificationSettings({ ...settings, [key]:value })); }
    catch { setError('Could not save preferences. Please try again.'); }
    finally { setSaving(false); }
  };
  return <div className="ytm-ui ytm-card ytm-settings" style={{ padding:20 }}><ThemeScope />
    <div className="ytm-eyebrow" style={{ marginBottom:12 }}>{t('settings.notifications')}</div>
    <div className="ytm-muted" style={{ fontSize:12, marginBottom:12 }}>{t('notifications.description')}</div>
    {settings ? <>
      <SettingsToggle label={t('notifications.device')} description={t('notifications.deviceHint')} checked={settings.connections} disabled={saving} onChange={value => void update('connections', value)} />
      <SettingsToggle label={t('notifications.connectionSound')} checked={settings.connectionSound} disabled={saving || !settings.connections} onChange={value => void update('connectionSound', value)} />
      <SettingsToggle label={t('notifications.nowPlaying')} description={t('notifications.nowPlayingHint')} checked={settings.tracks} disabled={saving} onChange={value => void update('tracks', value)} />
      <SettingsToggle label={t('notifications.songSound')} checked={settings.trackSound} disabled={saving || !settings.tracks} onChange={value => void update('trackSound', value)} />
    </> : <ButtonItem onClick={load}>{t('notifications.reload')}</ButtonItem>}
    {error && <div role="alert" className="ytm-error">{error}</div>}
  </div>;
};

const LanguageContent = () => {
  const { t, language, setLanguage, translateLyrics, setTranslateLyrics, translationLanguage, setTranslationLanguage } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [translationExpanded, setTranslationExpanded] = useState(false);
  return <div className="ytm-ui ytm-card ytm-settings" style={{ padding:20 }}><ThemeScope />
    <div className="ytm-eyebrow" style={{ marginBottom:8 }}>{t('language.title')}</div>
    <div className="ytm-muted" style={{ fontSize:12, lineHeight:1.5, marginBottom:14 }}>{t('language.description')}</div>
    <Focusable flow-children="vertical">
      <DialogButton className="ytm-button" aria-label={t('language.choose')} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
        style={{width:'100%',minWidth:0,display:'flex',alignItems:'center',justifyContent:'space-between',padding:'12px 14px',marginBottom:7}}>
        <span>{language === 'system' ? t('language.system') : languageOptions.find(option => option.id === language)?.name}</span><span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
      </DialogButton>
      {expanded && <Focusable flow-children="vertical" style={{padding:'4px 0 10px 12px'}}>
        {languageOptions.map(option => <DialogButton key={option.id} className="ytm-button" aria-pressed={language === option.id}
          onClick={() => { setLanguage(option.id as Language); setExpanded(false); }} style={{width:'100%',minWidth:0,display:'flex',alignItems:'center',justifyContent:'space-between',padding:'9px 12px',marginBottom:4}}>
          <span>{option.id === 'system' ? t('language.system') : option.name}</span><span aria-hidden="true">{language === option.id ? '✓' : ''}</span>
        </DialogButton>)}
      </Focusable>}
      <SettingsToggle icon={<MdTranslate size={20} aria-hidden="true"/>} label={t('language.translate')} description={t('language.translateHint')} checked={translateLyrics} onChange={setTranslateLyrics} />
      {translateLyrics && <>
        <div className="ytm-eyebrow" style={{margin:'16px 0 8px'}}>{t('language.translationLanguage')}</div>
        <DialogButton className="ytm-button" aria-label={t('language.translationLanguage')} aria-expanded={translationExpanded} onClick={() => setTranslationExpanded(value => !value)}
          style={{width:'100%',minWidth:0,display:'flex',alignItems:'center',justifyContent:'space-between',padding:'12px 14px',marginBottom:7}}>
          <span>{translationLanguage === 'follow' ? t('language.follow') : languageOptions.find(option => option.id === translationLanguage)?.name}</span><span aria-hidden="true">{translationExpanded ? '▴' : '▾'}</span>
        </DialogButton>
        {translationExpanded && <Focusable flow-children="vertical" style={{padding:'4px 0 10px 12px'}}>
          {([{id:'follow' as TranslationLanguage,name:t('language.follow')}, ...languageOptions.filter(option => option.id !== 'system').map(option => ({id:option.id as TranslationLanguage,name:option.name}))]).map(option =>
            <DialogButton key={option.id} className="ytm-button" aria-pressed={translationLanguage === option.id} onClick={() => { setTranslationLanguage(option.id); setTranslationExpanded(false); }}
              style={{width:'100%',minWidth:0,display:'flex',alignItems:'center',justifyContent:'space-between',padding:'9px 12px',marginBottom:4}}><span>{option.name}</span><span aria-hidden="true">{translationLanguage === option.id ? '✓' : ''}</span></DialogButton>)}
        </Focusable>}
      </>}
    </Focusable>
  </div>;
};

type AuthState = { authenticated: boolean };

type NetworkState = { uuid: string | null; name: string | null; trusted: boolean };

type PluginUpdateSnapshot = {
  currentVersion: string;
  latestVersion: string;
  stagedVersion: string;
  notifiedVersion: string;
  status: 'up_to_date' | 'checking' | 'update_available' | 'downloading' | 'staged_for_restart' | 'error';
  autoUpdate: boolean;
  notifyUpdates: boolean;
  lastChecked: number;
  error: string;
  releaseUrl: string;
  ytdlpVersion: string;
};

const UpdatesContent = () => {
  const { t } = useI18n();
  const [status, setStatus] = useState<PluginUpdateSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);

  const emitUpdateRefresh = (next: PluginUpdateSnapshot) => {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('ytm-plugin-update-refresh', { detail: next }));
    }
  };

  const loadStatus = async () => {
    setError('');
    try {
      const next = await call<[], PluginUpdateSnapshot>('get_plugin_update_status');
      if (next && typeof next.currentVersion === 'string') {
        setStatus(next);
        emitUpdateRefresh(next);
      }
    } catch {
      setError('Could not load update status. Please retry.');
    }
  };

  useEffect(() => { void loadStatus(); }, []);

  const togglePref = async (key: 'autoUpdate' | 'notifyUpdates', value: boolean) => {
    if (!status || saving) return;
    setSaving(true);
    setError('');
    try {
      const next = await call<[Record<string, boolean>], PluginUpdateSnapshot & { error?: string }>(
        'set_plugin_update_settings',
        { [key]: value }
      );
      if (next?.error) setError(next.error);
      else if (next && typeof next.currentVersion === 'string') {
        setStatus(next);
        emitUpdateRefresh(next);
      }
    } catch {
      setError('Could not save update preference.');
    } finally {
      setSaving(false);
    }
  };

  const checkNow = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await call<[], PluginUpdateSnapshot & { error?: string }>('check_plugin_updates');
      if (next && typeof next.currentVersion === 'string') {
        setStatus(next);
        emitUpdateRefresh(next);
      }
    } catch {
      setError('Could not check GitHub releases. Check your connection and retry.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const installAvailable = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await call<[], PluginUpdateSnapshot & { error?: string }>('apply_plugin_update');
      if (next && typeof next.currentVersion === 'string') {
        setStatus(next);
        emitUpdateRefresh(next);
      }
    } catch {
      setError('Could not download plugin update. Please retry.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const statusText = () => {
    if (busy) return t('updates.statusChecking');
    if (!status) return t('common.loading');
    if (status.status === 'staged_for_restart' && status.stagedVersion) {
      return t('updates.statusStaged', { version: status.stagedVersion });
    }
    if (status.status === 'downloading') {
      return t('updates.statusDownloading', { version: status.latestVersion || status.currentVersion });
    }
    if (status.status === 'checking') {
      return t('updates.statusChecking');
    }
    if (status.status === 'update_available' && status.latestVersion && status.latestVersion !== status.currentVersion) {
      return t('updates.statusAvailable', { version: status.latestVersion });
    }
    return t('updates.statusUpToDate');
  };

  const statusColor = status?.status === 'staged_for_restart'
    ? '#86efac'
    : status?.status === 'update_available' || status?.status === 'downloading'
      ? '#93c5fd'
      : '#cbd5e1';

  return (
    <div className="ytm-ui ytm-card ytm-settings" style={{ padding: 20 }}>
      <ThemeScope />
      <div className="ytm-eyebrow" style={{ marginBottom: 8 }}>{t('updates.title')}</div>
      <div className="ytm-muted" style={{ fontSize: 12, lineHeight: 1.55, marginBottom: 14 }}>
        {t('updates.description')}
      </div>

      <div className="ytm-update-status-card" style={{ padding: '14px 16px', marginBottom: 14, borderRadius: 16, background: 'rgba(255, 255, 255, 0.055)', border: '1px solid rgba(255, 255, 255, 0.09)' }}>
        <div role="status" className="ytm-update-banner" style={{ fontSize: 13.5, fontWeight: 700, color: statusColor, marginBottom: 10, lineHeight: 1.4 }}>
          {statusText()}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, fontSize: 12 }}>
          <div>
            <div className="ytm-muted" style={{ fontSize: 11 }}>{t('updates.installed')}</div>
            <div style={{ fontWeight: 650, marginTop: 2 }}>{status?.currentVersion ? `v${status.currentVersion}` : '—'}</div>
          </div>
          <div>
            <div className="ytm-muted" style={{ fontSize: 11 }}>{t('updates.audioEngine')}</div>
            <div style={{ fontWeight: 650, marginTop: 2 }}>{status?.ytdlpVersion || '—'}</div>
          </div>
        </div>
      </div>

      {(error || status?.error) && (
        <div role="alert" className="ytm-error" style={{ marginBottom: 12 }}>
          {error || status?.error}
        </div>
      )}

      {status && (
        <>
          <SettingsToggle
            icon={<MdPublic size={18} aria-hidden="true" />}
            label={t('updates.autoToggle')}
            description={t('updates.autoHint')}
            checked={status.autoUpdate}
            disabled={saving || busy}
            onChange={val => void togglePref('autoUpdate', val)}
          />
          <SettingsToggle
            label={t('updates.notifyToggle')}
            description={t('updates.notifyHint')}
            checked={status.notifyUpdates}
            disabled={saving}
            onChange={val => void togglePref('notifyUpdates', val)}
          />
        </>
      )}

      {status?.status === 'update_available' && status.latestVersion && status.latestVersion !== status.currentVersion && (
        <div style={{ marginTop: 8 }}>
          <ButtonItem disabled={busy || saving} onClick={() => void installAvailable()}>
            {busy ? t('common.loading') : t('updates.installNow', { version: status.latestVersion })}
          </ButtonItem>
        </div>
      )}

      <div style={{ marginTop: 6 }}>
        <ButtonItem disabled={busy || saving} onClick={() => void checkNow()}>
          {busy ? t('updates.statusChecking') : t('updates.checkNow')}
        </ButtonItem>
      </div>
    </div>
  );
};

const AuthContent = () => {
  const { t } = useI18n();
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [filePath, setFilePath] = useState('/home/deck/yt-music-headers.txt');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [imported, setImported] = useState('');
  const [showFileImport, setShowFileImport] = useState(false);
  const importBrowser = async () => {
    if (saving) return;
    setSaving(true); setError(''); setImported('');
    try {
      const result = await call<[], {success?:boolean; error?:string; browser?:string}>('import_browser_session');
      if (!result.success) setError(result.error || 'Could not import browser session.');
      else { setImported(result.browser ? `Connected from ${result.browser}.` : 'Connected. Your session is saved on this Deck.'); await refresh(); }
    } catch { setError('Could not import browser session. Please retry.'); }
    finally { setSaving(false); }
  };

  const refresh = async () => {
    try {
      const next = await call<[], AuthState>('get_auth_state');
      setAuthState(next);
      window.dispatchEvent(new CustomEvent('ytm-auth-changed', { detail:next.authenticated }));
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => { void refresh(); }, []);

  const handleLoadFile = async () => {
    if (!filePath.trim()) {
      setError('Please enter a file path.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const result = await call<[string], { success?: boolean; error?: string }>(
        'load_headers_from_file', filePath.trim()
      );
      if (result.error) {
        setError(result.error);
      } else {
        await refresh();
      }
    } catch (e) {
      setError(String(e));
    }
    setSaving(false);
  };

  const handleSignOut = async () => {
    try {
      await call<[], { success: boolean }>('sign_out');
      await refresh();
    } catch (e) {
      setError(`Sign out failed: ${String(e)}`);
    }
  };

  if (!authState) {
    return <div style={{ padding: '16px', color: 'var(--gpSystemLighterGrey)' }}>Loading...</div>;
  }

  return (
    <div className="ytm-ui ytm-card ytm-settings" style={{ padding:20 }}><ThemeScope />
      <div className="ytm-eyebrow" style={{ marginBottom:16 }}>{t('settings.accountTitle')}</div>
      <div style={{padding:16,marginBottom:16,borderRadius:8,background:'#29323d'}}>
        <div style={{fontSize:14,fontWeight:600,marginBottom:6}}>{t('settings.importTitle')}</div>
        <div className="ytm-muted" style={{fontSize:12,lineHeight:1.6,marginBottom:10}}>
          {t('settings.importHint')}
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:6,marginBottom:12,fontSize:11}} aria-label={t('settings.supported')}>
          {[
            {name:'Firefox',icon:<SiFirefoxbrowser color="#ed7b30" />},
            {name:'Zen',icon:<SiZenbrowser color="#a5b8e7" />},
            {name:'LibreWolf',icon:<SiLibrewolf color="#8bb7df" />},
            {name:'Waterfox',icon:<MdPublic color="#75b9ca" />},
            {name:'Floorp',icon:<SiFloorp color="#dba36d" />},
          ].map(browser => <span key={browser.name} style={{display:'flex',alignItems:'center',gap:6,minWidth:0,padding:'5px 7px',borderRadius:6,background:'rgba(255,255,255,.055)',whiteSpace:'nowrap'}}>{browser.icon}<span style={{overflow:'hidden',textOverflow:'ellipsis'}}>{browser.name}</span></span>)}
        </div>
        <div className="ytm-muted" style={{fontSize:11,lineHeight:1.45,marginBottom:12}}>{t('settings.manualAvailable')}</div>
        <DialogButton className="ytm-button" disabled={saving} onClick={() => void importBrowser()}
          style={{display:'flex',alignItems:'center',justifyContent:'center',gap:10,minWidth:0,width:'100%'}}>
          <MdCookie size={22} style={{color:'#d9a66c'}} />{saving ? t('settings.importing') : t('settings.import')}
        </DialogButton>
        {imported && <div role="status" style={{fontSize:12,color:'#b9dbc3',marginTop:10}}>{imported}</div>}
      </div>
      {error && <div style={{ padding: '8px 0', color: '#ff6b6b', fontSize: '12px' }}>{error}</div>}
      {authState.authenticated ? (
        <Focusable flow-children="horizontal" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0'
        }}>
          <span style={{ color: '#4caf50', fontSize: '14px' }}>{t('settings.authenticated')}</span>
          <DialogButton
            disabled={saving}
            style={{ width: 'auto', minWidth: '100px', padding: '8px 16px', fontSize: '13px' }}
            onClick={() => void handleSignOut()}
          >
            {t('settings.signOut')}
          </DialogButton>
        </Focusable>
      ) : (
        <>
          <div role="status" style={{ fontSize:13, lineHeight:1.5, marginBottom:16 }}>
            {t('settings.castOnlyHint')}
          </div>
        </>
      )}
      <DialogButton className="ytm-button" disabled={saving} onClick={() => setShowFileImport(value => !value)}
            style={{width:'100%',minWidth:0,fontSize:12,marginBottom:12}}>
        {showFileImport ? t('settings.hideManual') : t('settings.showManual')}
      </DialogButton>
      {showFileImport && <><div style={{
            fontSize: '13px', color: 'var(--gpSystemLighterGrey)', lineHeight: '1.6', marginBottom: '16px'
          }}>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual1')}</div>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual2')}</div>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual3')}</div>
            <div style={{ margin:'12px 0 5px',color:'white',fontWeight:600 }}>Chrome, Chromium, Brave, Edge, Opera or Vivaldi</div>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual4')}</div>
            <div style={{ margin:'12px 0 5px',color:'white',fontWeight:600 }}>Firefox and Firefox-based browsers</div>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual4')}</div>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual5')}</div>
            <div style={{ marginBottom: '8px' }}>{t('settings.manual6')}</div>
            <div>{t('settings.manual7')}</div>
          </div>
          <TextField value={filePath} onChange={(e) => setFilePath(e.target.value)} />
          <div style={{ marginTop: '8px' }}>
            <ButtonItem disabled={saving} onClick={() => void handleLoadFile()}>
              {saving ? t('common.loading') : t('settings.loadConnect')}
            </ButtonItem>
          </div></>}
    </div>
  );
};

const CastContent = () => {
  const { t } = useI18n();
  const [deviceName, setDeviceName] = useState('SteamDeck');
  const [deviceNameInput, setDeviceNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [network, setNetwork] = useState<NetworkState | null>(null);
  const [message, setMessage] = useState('');
  const [restarting,setRestarting] = useState(false);
  const restartBusy=useRef(false),messageRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(message)messageRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'});},[message]);

  const refresh = async () => {
    try {
      const value = await apiGetNetwork();
      setNetwork(value);
    } catch (e) {
      setMessage(String(e));
    }
    try {
      const value = await call<[], { name: string }>('get_cast_device_name');
      setDeviceName(value.name);
      setDeviceNameInput(value.name);
    } catch (e) {
      setMessage(String(e));
    }
  };

  useEffect(() => { void refresh(); }, []);

  const saveDeviceName = async () => {
    const value = deviceNameInput.trim();
    if (!value) return;
    setSavingName(true);
    setMessage('');
    try {
      const result = await call<[string], { success?: boolean; name?: string; error?: string }>(
        'set_cast_device_name', value
      );
      if (result.success) {
        setDeviceName(result.name ?? value);
        setDeviceNameInput(result.name ?? value);
        setMessage('Device name updated.');
      } else {
        setMessage(result.error ?? 'Could not update device name.');
      }
    } catch (e) {
      setMessage(String(e));
    }
    setSavingName(false);
  };

  const toggleTrust = async () => {
    setMessage('');
    try {
      const result = network?.trusted ? await apiUntrustNetwork() : await apiTrustNetwork();
      if (result?.ok) await refresh();
      else setMessage('Could not update network trust.');
    } catch (e) {
      setMessage(String(e));
    }
  };

  return (
    <div className="ytm-ui ytm-card ytm-settings" style={{ padding:20 }}><ThemeScope />
      <div className="ytm-eyebrow" style={{ marginBottom:8 }}>{t('settings.castTitle')}</div>
      {message && <div ref={messageRef} role="status" className="ytm-cast-status" style={{ color:'#c5d5e8', fontSize:12, lineHeight:1.5, padding:'10px 12px', marginBottom:14, borderRadius:8, background:'#29323d', overflowWrap:'anywhere', scrollMarginBlock:16 }}>{message}</div>}
      <div style={{ padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.08)', marginBottom: '10px' }}>
        <div style={{ fontSize: '12px', color: 'var(--gpSystemLighterGrey)', marginBottom: '6px' }}>{t('settings.deviceName')}</div>
        <TextField value={deviceNameInput} onChange={(e) => setDeviceNameInput(e.target.value)} />
        <ButtonItem disabled={savingName || restarting} onClick={() => void saveDeviceName()}>
          {savingName ? t('common.loading') : t('settings.saveDeviceName')}
        </ButtonItem>
        <div style={{ fontSize: '11px', color: 'var(--gpSystemLighterGrey)' }}>{t('settings.advertised',{name:deviceName})}</div>
      </div>
      <div style={{ fontSize: '13px', color: 'var(--gpSystemLighterGrey)', lineHeight: '1.5', marginBottom: '16px' }}>
        {t('settings.castHint')}
      </div>
      <div style={{ padding: '10px 0', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ fontSize: '12px', color: 'var(--gpSystemLighterGrey)' }}>{t('settings.network')}</div>
        <div style={{ marginTop: '4px', fontSize: '14px' }}>{network?.name ?? t('settings.notDetected')}</div>
      </div>
      <ButtonItem disabled={restarting} onClick={() => void toggleTrust()}>
        {network?.trusted ? t('settings.untrust') : t('settings.trust')}
      </ButtonItem>
      {network?.trusted && <div style={{ color: '#4caf50', fontSize: '12px', padding: '8px 0' }}>{t('settings.castEnabled')}</div>}
      <div style={{fontSize:12,lineHeight:1.5,color:'var(--gpSystemLighterGrey)',margin:'14px 0 5px'}}>
        {t('settings.restartHint')}
      </div>
      <ButtonItem disabled={restarting || savingName} onClick={async () => {
        if(restartBusy.current)return;
        restartBusy.current=true;setRestarting(true);
        setMessage(t('settings.restarting'));
        try {
          const result = await call<[], {success?:boolean; error?:string}>('hard_reset');
          setMessage(result.success ? t('settings.restarted') : (result.error || t('settings.restartFailed')));
        } catch { setMessage(t('settings.restartFailed')); }
        finally{restartBusy.current=false;setRestarting(false);}
      }}>{t('settings.restart')}</ButtonItem>
    </div>
  );
};

export const SettingsPage = () => {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const cancel = (event: { preventDefault():void; stopPropagation():void }) => { event.preventDefault(); event.stopPropagation(); void returnBrowseToPlayer(1, root.current); };
  return <Focusable ref={root} noFocusRing style={{width:'100%',height:'100%',minHeight:0}} onCancelActionDescription={t('common.back')}
    onCancel={cancel} onCancelButton={cancel}>
    <SidebarNavigation
    title="YouTube Music"
    showTitle
    pages={[
      { title: t('settings.account'), content: <AuthContent />, route: '/youtube-music-settings/auth', visible: true },
      { title: t('settings.cast'), content: <CastContent />, route: '/youtube-music-settings/cast', visible: true },
      { title: t('settings.notifications'), content: <NotificationsContent />, route: '/youtube-music-settings/notifications', visible: true },
      { title: t('settings.language'), content: <LanguageContent />, route: '/youtube-music-settings/language', visible: true },
      { title: t('settings.updates'), content: <UpdatesContent />, route: '/youtube-music-settings/updates', visible: true },
    ]}
    />
  </Focusable>;
};
