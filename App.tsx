import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, PanResponder, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as VideoThumbnails from 'expo-video-thumbnails';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { captureRef } from 'react-native-view-shot';

/* Sowa Cut — Expo Go test build. Liner black + pistachio (exact tokens). */
const C = {
  bg: '#000000', surface: '#141414', surface2: '#1e1e1c', text: '#f5f5f0',
  dim: '#9a9a92', border: '#262624', accent: '#c8f169', onAccent: '#141a05',
  danger: '#ff8a7a',
};

type Kind = 'video' | 'photo';
type Aspect = '9:16' | '16:9' | '1:1' | '4:5';
type Panel = 'edit' | 'text' | 'filter' | 'enhance' | 'ai' | 'export' | 'projects';

interface Clip {
  id: string; uri: string; name: string; kind: Kind;
  duration: number; start: number; end: number;
  width: number; height: number; thumb?: string;
  speed: number; volume: number; muted: boolean;
  filter: string; brightness: number; contrast: number; saturation: number; warmth: number;
  sharpen: number; denoise: number; stabilize: number; enhance: number;
}
interface TextOverlay {
  id: string; text: string; y: number; size: number; color: string; bg: boolean;
}
interface Project {
  id: string; name: string; savedAt: number; aspect: Aspect;
  clips: Clip[]; texts: TextOverlay[];
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60); const sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
};
const clipLen = (c: Clip) => Math.max(0.1, (c.end - c.start) / c.speed);

const FILTERS: Record<string, { b: number; c: number; s: number; w: number; tint: string; tintA: number }> = {
  None: { b: 0, c: 0, s: 0, w: 0, tint: '#000000', tintA: 0 },
  Vivid: { b: 0.04, c: 0.18, s: 0.45, w: 0.05, tint: '#ff7a00', tintA: 0.05 },
  Warm: { b: 0.03, c: 0.05, s: 0.15, w: 0.6, tint: '#ff9a3c', tintA: 0.14 },
  Cool: { b: 0.02, c: 0.08, s: 0.1, w: -0.6, tint: '#3c8cff', tintA: 0.14 },
  Mono: { b: 0.02, c: 0.22, s: -1, w: 0, tint: '#808080', tintA: 0 },
  Fade: { b: 0.14, c: -0.25, s: -0.35, w: 0.1, tint: '#f5f5f0', tintA: 0.1 },
  Punch: { b: -0.02, c: 0.32, s: 0.3, w: 0, tint: '#000000', tintA: 0.06 },
  Pistachio: { b: 0.03, c: 0.12, s: 0.2, w: -0.1, tint: '#c8f169', tintA: 0.1 },
};
const ASPECTS: { key: Aspect; ratio: number; icon: string; label: string }[] = [
  { key: '9:16', ratio: 9 / 16, icon: 'phone-portrait-outline', label: '9:16 Reel' },
  { key: '16:9', ratio: 16 / 9, icon: 'tv-outline', label: '16:9 Wide' },
  { key: '1:1', ratio: 1, icon: 'square-outline', label: '1:1 Square' },
  { key: '4:5', ratio: 4 / 5, icon: 'tablet-portrait-outline', label: '4:5 Post' },
];
const TEXT_COLORS = ['#f5f5f0', '#c8f169', '#000000', '#ff8a7a', '#ffd166', '#7ac7ff'];
const STORE_KEY = 'sowa-cut-projects-v1';
const AUTO_KEY = 'sowa-cut-autosave-v1';

function newClip(p: Partial<Clip> & { uri: string; name: string; kind: Kind; duration: number }): Clip {
  return {
    id: uid(), width: 0, height: 0, start: 0, end: p.duration,
    speed: 1, volume: 1, muted: false, filter: 'None',
    brightness: 0, contrast: 0, saturation: 0, warmth: 0,
    sharpen: 0, denoise: 0, stabilize: 0, enhance: 0, ...p,
  };
}

type IconName = React.ComponentProps<typeof Ionicons>['name'];
function Btn(props: {
  icon: IconName; label?: string; onPress: () => void; active?: boolean;
  primary?: boolean; danger?: boolean; small?: boolean; disabled?: boolean;
}) {
  const fg = props.primary ? C.onAccent : props.active ? '#000000' : props.danger ? C.danger : C.text;
  return (
    <Pressable
      onPress={props.onPress} disabled={props.disabled}
      accessibilityRole="button" accessibilityLabel={props.label ?? props.icon}
      style={({ pressed }) => [
        st.btn, props.small && st.btnSmall,
        props.primary && { backgroundColor: C.accent },
        props.active && !props.primary && { backgroundColor: C.text },
        props.disabled && { opacity: 0.35 }, pressed && { opacity: 0.75 },
      ]}>
      <Ionicons name={props.icon} size={props.small ? 16 : 19} color={fg} />
      {!!props.label && (
        <Text style={[st.btnLabel, props.small && { fontSize: 12 }, { color: fg }]}>{props.label}</Text>
      )}
    </Pressable>
  );
}

function Slider(props: {
  icon: IconName; label: string; value: number; min: number; max: number;
  format?: (v: number) => string; onChange: (v: number) => void;
}) {
  const widthRef = useRef(1);
  const latest = useRef(props); latest.current = props;
  const ratio = clamp((props.value - props.min) / (props.max - props.min || 1), 0, 1);
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      const p = latest.current;
      const r = clamp(e.nativeEvent.locationX / widthRef.current, 0, 1);
      p.onChange(p.min + r * (p.max - p.min));
    },
    onPanResponderMove: (e) => {
      const p = latest.current;
      const r = clamp(e.nativeEvent.locationX / widthRef.current, 0, 1);
      p.onChange(p.min + r * (p.max - p.min));
    },
  })).current;
  return (
    <View style={st.sliderRow}>
      <Ionicons name={props.icon} size={17} color={C.dim} />
      <Text style={st.sliderLabel}>{props.label}</Text>
      <View style={st.sliderTrack} {...pan.panHandlers}
        onLayout={(e) => { widthRef.current = e.nativeEvent.layout.width; }}>
        <View style={st.sliderBase} pointerEvents="none" />
        <View style={[st.sliderFill, { width: `${ratio * 100}%` }]} pointerEvents="none" />
        <View style={[st.sliderKnob, { left: `${ratio * 100}%` }]} pointerEvents="none" />
      </View>
      <Text style={st.sliderVal}>{props.format ? props.format(props.value) : props.value.toFixed(2)}</Text>
    </View>
  );
}

function SectionTitle(props: { icon: IconName; title: string; sub?: string }) {
  return (
    <View style={{ marginBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name={props.icon} size={18} color={C.accent} />
        <Text style={st.h2}>{props.title}</Text>
      </View>
      {!!props.sub && <Text style={st.sub}>{props.sub}</Text>}
    </View>
  );
}

export default function App() {
  const [clips, setClips] = useState<Clip[]>([]);
  const [texts, setTexts] = useState<TextOverlay[]>([]);
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selTextId, setSelTextId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('edit');
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0); // timeline seconds
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [projectName, setProjectName] = useState('Untitled cut');
  const [projects, setProjects] = useState<Project[]>([]);
  const [aiReport, setAiReport] = useState<string[]>([]);
  const [undoSnap, setUndoSnap] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const previewRef = useRef<any>(null);
  const loadedUriRef = useRef<string>('');
  const stateRef = useRef({ clips, playing, playhead });
  stateRef.current = { clips, playing, playhead };

  const total = useMemo(() => clips.reduce((a, c) => a + clipLen(c), 0), [clips]);
  const selected = clips.find((c) => c.id === selectedId) ?? clips[0] ?? null;
  const selText = texts.find((t) => t.id === selTextId) ?? texts[texts.length - 1] ?? null;

  // clip under playhead
  const { curClip, curOffset } = useMemo(() => {
    let acc = 0;
    for (const c of clips) {
      const len = clipLen(c);
      if (playhead < acc + len || c === clips[clips.length - 1]) {
        return { curClip: c, curOffset: clamp(playhead - acc, 0, len) };
      }
      acc += len;
    }
    return { curClip: null as Clip | null, curOffset: 0 };
  }, [clips, playhead]);
  const previewClip = playing || playhead > 0 ? curClip : selected;

  const player = useVideoPlayer(null, (p) => { p.loop = false; p.timeUpdateEventInterval = 0.1; });

  const say = (m: string) => { setNotice(m); };
  const patchClip = useCallback((id: string, patch: Partial<Clip>) => {
    setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  /* ----- load autosave + projects ----- */
  useEffect(() => {
    (async () => {
      try {
        const [auto, list] = await Promise.all([
          AsyncStorage.getItem(AUTO_KEY), AsyncStorage.getItem(STORE_KEY),
        ]);
        if (list) setProjects(JSON.parse(list) as Project[]);
        if (auto) {
          const p = JSON.parse(auto) as Project;
          if (p.clips?.length) {
            setClips(p.clips); setTexts(p.texts ?? []); setAspect(p.aspect ?? '9:16');
            setProjectName(p.name ?? 'Untitled cut'); setSelectedId(p.clips[0].id);
            say('Restored your last session from this phone.');
          }
        }
      } catch { /* first run */ }
    })();
  }, []);

  /* ----- autosave (debounced) ----- */
  useEffect(() => {
    const t = setTimeout(() => {
      const p: Project = { id: 'auto', name: projectName, savedAt: Date.now(), aspect, clips, texts };
      AsyncStorage.setItem(AUTO_KEY, JSON.stringify(p)).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [clips, texts, aspect, projectName]);

  /* ----- preview player sync ----- */
  useEffect(() => {
    const c = previewClip;
    if (!c || c.kind !== 'video') { try { player.pause(); } catch {} return; }
    try {
      if (loadedUriRef.current !== c.uri) {
        loadedUriRef.current = c.uri;
        player.replace({ uri: c.uri });
      }
      player.playbackRate = c.speed;
      player.volume = c.volume;
      player.muted = c.muted;
      if (!playing) {
        const target = c.start + curOffset * c.speed;
        if (Math.abs(player.currentTime - target) > 0.35) player.currentTime = target;
      }
    } catch { /* player not ready yet */ }
  }, [previewClip, curOffset, playing, player]);

  /* ----- playback engine: sequence through timeline ----- */
  useEffect(() => {
    if (!playing) return;
    const iv = setInterval(() => {
      const { clips: cs, playhead: ph } = stateRef.current;
      if (!cs.length) { setPlaying(false); return; }
      let acc = 0; let cur: Clip | null = null; let off = 0; let idx = -1;
      for (let i = 0; i < cs.length; i++) {
        const len = clipLen(cs[i]);
        if (ph < acc + len) { cur = cs[i]; off = ph - acc; idx = i; break; }
        acc += len;
      }
      if (!cur) { setPlaying(false); setPlayhead(0); try { player.pause(); } catch {} return; }
      if (cur.kind === 'video') {
        try {
          if (loadedUriRef.current !== cur.uri) {
            loadedUriRef.current = cur.uri;
            player.replace({ uri: cur.uri });
            player.currentTime = cur.start + off * cur.speed;
          }
          player.playbackRate = cur.speed; player.volume = cur.volume; player.muted = cur.muted;
          if (!player.playing) player.play();
          const srcT = player.currentTime;
          if (srcT >= cur.end - 0.05) {
            const nextAcc = acc + clipLen(cur);
            if (idx >= cs.length - 1) { setPlaying(false); setPlayhead(0); player.pause(); }
            else setPlayhead(nextAcc + 0.001);
          } else {
            setPlayhead(acc + clamp((srcT - cur.start) / cur.speed, 0, clipLen(cur)));
          }
        } catch { /* buffering */ }
      } else {
        try { player.pause(); } catch {}
        const next = ph + 0.1;
        const tot = cs.reduce((a, c) => a + clipLen(c), 0);
        if (next >= tot) { setPlaying(false); setPlayhead(0); } else setPlayhead(next);
      }
    }, 100);
    return () => clearInterval(iv);
  }, [playing, player]);

  const togglePlay = () => {
    if (!clips.length) { say('Import a video or photo first.'); return; }
    if (playing) { setPlaying(false); try { player.pause(); } catch {} }
    else {
      if (playhead >= total - 0.05) setPlayhead(0);
      setPlaying(true);
    }
  };
  const seekTimeline = (t: number) => {
    setPlayhead(clamp(t, 0, Math.max(0, total - 0.01)));
    // select clip under new playhead
    let acc = 0;
    for (const c of clips) { const len = clipLen(c); if (t < acc + len) { setSelectedId(c.id); break; } acc += len; }
  };

  /* ----- import ----- */
  const addClips = async (incoming: Clip[]) => {
    if (!incoming.length) return;
    setClips((cs) => [...cs, ...incoming]);
    setSelectedId(incoming[0].id);
    say(`Added ${incoming.length} clip${incoming.length > 1 ? 's' : ''} to the timeline.`);
    // thumbnails for videos (best effort)
    for (const c of incoming) {
      if (c.kind === 'video') {
        try {
          const th = await VideoThumbnails.getThumbnailAsync(c.uri, { time: 500, quality: 0.6 });
          patchClip(c.id, { thumb: th.uri });
        } catch { /* remote/unsupported — icon placeholder stays */ }
      }
    }
  };

  const importMedia = async () => {
    try {
      setBusy('Opening your library…');
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { say('Photo library permission was denied. Allow it in Settings to import.'); return; }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos', 'images'], allowsMultipleSelection: true, quality: 1,
      });
      if (res.canceled) { say('Import cancelled.'); return; }
      const made = res.assets.map((a) => {
        const isVideo = a.type === 'video';
        const dur = isVideo ? Math.max(0.5, (a.duration ?? 5000) / 1000) : 3;
        return newClip({
          uri: a.uri, kind: isVideo ? 'video' : 'photo', duration: dur,
          name: a.fileName ?? (isVideo ? 'Video clip' : 'Photo'),
          width: a.width ?? 0, height: a.height ?? 0,
          thumb: isVideo ? undefined : a.uri,
        });
      });
      await addClips(made);
    } catch (e: any) {
      say(`Import failed: ${e?.message ?? e}`);
    } finally { setBusy(''); }
  };

  const addSample = async () => {
    await addClips([
      newClip({
        uri: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
        name: 'Sample — For Bigger Blazes', kind: 'video', duration: 15, width: 1280, height: 720,
      }),
      newClip({
        uri: 'https://picsum.photos/id/1015/720/1280',
        name: 'Sample photo', kind: 'photo', duration: 3, width: 720, height: 1280,
        thumb: 'https://picsum.photos/id/1015/720/1280',
      }),
    ]);
  };

  /* ----- clip ops ----- */
  const splitSelected = () => {
    if (!selected) return;
    // split at playhead if inside selected clip, else midpoint
    let acc = 0; let at = (selected.start + selected.end) / 2;
    for (const c of clips) {
      const len = clipLen(c);
      if (c.id === selected.id && playhead > acc + 0.15 && playhead < acc + len - 0.15) {
        at = c.start + (playhead - acc) * c.speed;
      }
      acc += len;
    }
    if (at - selected.start < 0.2 || selected.end - at < 0.2) { say('Move the playhead inside the clip to split there.'); return; }
    const a: Clip = { ...selected, end: at };
    const b: Clip = { ...selected, id: uid(), start: at, name: `${selected.name} (2)` };
    setClips((cs) => cs.flatMap((c) => (c.id === selected.id ? [a, b] : [c])));
    setSelectedId(b.id);
    say(`Split at ${fmt(at)} in the source.`);
  };
  const duplicateSelected = () => {
    if (!selected) return;
    const copy: Clip = { ...selected, id: uid(), name: `${selected.name} copy` };
    setClips((cs) => {
      const i = cs.findIndex((c) => c.id === selected.id);
      const out = [...cs]; out.splice(i + 1, 0, copy); return out;
    });
    setSelectedId(copy.id); say('Clip duplicated.');
  };
  const deleteSelected = () => {
    if (!selected) return;
    setClips((cs) => cs.filter((c) => c.id !== selected.id));
    setSelectedId(null); setPlayhead(0); say('Clip deleted.');
  };
  const moveSelected = (dir: -1 | 1) => {
    if (!selected) return;
    setClips((cs) => {
      const i = cs.findIndex((c) => c.id === selected.id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= cs.length) return cs;
      const out = [...cs]; [out[i], out[j]] = [out[j], out[i]]; return out;
    });
    say(dir < 0 ? 'Moved earlier in the timeline.' : 'Moved later in the timeline.');
  };

  /* ----- text ops ----- */
  const addText = () => {
    const t: TextOverlay = {
      id: uid(), text: textDraft.trim() || 'Your text', y: 0.78, size: 28,
      color: '#f5f5f0', bg: true,
    };
    setTexts((ts) => [...ts, t]); setSelTextId(t.id); setTextDraft('');
    say('Text overlay added — style it below.');
  };
  const patchText = (id: string, patch: Partial<TextOverlay>) =>
    setTexts((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  /* ----- AI Auto Edit: real on-device heuristics, honest limits ----- */
  const runAiAutoEdit = (style: 'reel' | 'clean' | 'punchy') => {
    if (!clips.length) { say('Import clips first, then run AI Auto Edit.'); return; }
    setUndoSnap(JSON.stringify({ clips, texts, aspect }));
    const report: string[] = [];
    const cap = style === 'reel' ? 6 : style === 'punchy' ? 4 : 10;
    let out = clips.map((c) => {
      const n = { ...c };
      const srcLen = c.end - c.start;
      if (c.kind === 'video' && srcLen > cap) {
        // keep the middle section — intros/outros are usually the weakest part
        const mid = (c.start + c.end) / 2;
        n.start = clamp(mid - cap / 2, 0, Math.max(0, c.duration - cap));
        n.end = n.start + cap;
        report.push(`Trimmed “${c.name}” ${srcLen.toFixed(1)}s → ${cap}s (kept the middle).`);
      }
      if (c.kind === 'photo' && (c.end - c.start) > 3) {
        n.end = n.start + 3; report.push(`Photo “${c.name}” set to 3s on screen.`);
      }
      if (style === 'punchy' && c.kind === 'video') { n.speed = 1.25; }
      if (style === 'reel' && c.kind === 'video' && srcLen > 8) { n.speed = 1.5; report.push(`Sped “${c.name}” to 1.5× to keep pace.`); }
      n.volume = c.muted ? c.volume : 0.9;
      n.filter = style === 'punchy' ? 'Punch' : style === 'reel' ? 'Vivid' : 'Fade';
      n.enhance = Math.max(c.enhance, 0.5);
      n.sharpen = Math.max(c.sharpen, 0.4);
      n.denoise = Math.max(c.denoise, 0.3);
      n.stabilize = Math.max(c.stabilize, c.kind === 'video' ? 0.4 : 0);
      return n;
    });
    // order: strongest (highest resolution) clip first as the hook, rest keep order
    if (out.length > 2) {
      const hook = [...out].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (hook.id !== out[0].id) {
        out = [hook, ...out.filter((c) => c.id !== hook.id)];
        report.push(`Moved “${hook.name}” first as the hook (highest resolution).`);
      }
    }
    // aspect from majority orientation
    const portrait = out.filter((c) => c.height > c.width).length;
    const landscape = out.filter((c) => c.width > c.height).length;
    const nextAspect: Aspect = style === 'reel' ? '9:16' : portrait >= landscape ? '9:16' : '16:9';
    if (nextAspect !== aspect) { setAspect(nextAspect); report.push(`Canvas set to ${nextAspect} from clip orientation.`); }
    // caption from first clip name if no text yet
    if (!texts.length) {
      const title = out[0].name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').slice(0, 42);
      const t: TextOverlay = { id: uid(), text: title || 'My cut', y: 0.8, size: 30, color: '#f5f5f0', bg: true };
      setTexts([t]); setSelTextId(t.id);
      report.push(`Added title caption “${t.text}” (edit it in Text).`);
    }
    report.push(`Applied ${style === 'punchy' ? 'Punch' : style === 'reel' ? 'Vivid' : 'Fade'} filter + Enhance 50% to every clip.`);
    report.push('Volume normalised to 90% on unmuted clips.');
    setClips(out); setPlayhead(0); setSelectedId(out[0]?.id ?? null);
    setAiReport(report);
    say('AI Auto Edit done. Review the changes — Undo is below if you hate it.');
  };
  const undoAi = () => {
    if (!undoSnap) return;
    try {
      const s = JSON.parse(undoSnap);
      setClips(s.clips); setTexts(s.texts); setAspect(s.aspect);
      setUndoSnap(null); setAiReport([]); say('Undid AI Auto Edit.');
    } catch { say('Undo snapshot was unreadable.'); }
  };

  /* ----- projects ----- */
  const persistProjects = async (list: Project[]) => {
    setProjects(list);
    await AsyncStorage.setItem(STORE_KEY, JSON.stringify(list)).catch(() => {});
  };
  const saveProject = async () => {
    if (!clips.length) { say('Nothing to save yet — import a clip first.'); return; }
    const p: Project = {
      id: uid(), name: projectName.trim() || 'Untitled cut',
      savedAt: Date.now(), aspect, clips, texts,
    };
    await persistProjects([p, ...projects]);
    say(`Saved “${p.name}” on this phone (${clips.length} clips).`);
  };
  const loadProject = (p: Project) => {
    setClips(p.clips); setTexts(p.texts ?? []); setAspect(p.aspect);
    setProjectName(p.name); setSelectedId(p.clips[0]?.id ?? null);
    setPlayhead(0); setPanel('edit'); say(`Loaded “${p.name}”.`);
  };
  const deleteProject = async (id: string) => {
    await persistProjects(projects.filter((p) => p.id !== id));
    say('Project deleted from this phone.');
  };
  const newProject = () => {
    Alert.alert('Start a new project?', 'The current timeline clears. Saved projects stay saved.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'New project', style: 'destructive', onPress: () => {
          setClips([]); setTexts([]); setPlayhead(0); setSelectedId(null);
          setProjectName('Untitled cut'); setAiReport([]); say('Fresh timeline. Import something good.');
        },
      },
    ]);
  };

  /* ----- export (what Expo Go can really do) ----- */
  const editPlan = () => ({
    app: 'Sowa Cut (Expo Go test build)', version: 1, name: projectName,
    aspect, totalDurationSec: Number(total.toFixed(2)),
    clips: clips.map((c, i) => ({
      order: i + 1, name: c.name, kind: c.kind, source: c.uri,
      trimStartSec: Number(c.start.toFixed(2)), trimEndSec: Number(c.end.toFixed(2)),
      speed: c.speed, volume: c.muted ? 0 : c.volume, filter: c.filter,
      brightness: c.brightness, contrast: c.contrast, saturation: c.saturation, warmth: c.warmth,
      enhance: { overall: c.enhance, sharpen: c.sharpen, denoise: c.denoise, stabilize: c.stabilize },
    })),
    texts: texts.map((t) => ({ text: t.text, y: t.y, size: t.size, color: t.color, background: t.bg })),
    note: 'Full rendered MP4 export runs in the native Sowa Cut build. This file is the complete edit decision list.',
  });

  const shareEditPlan = async () => {
    if (!clips.length) { say('Import clips before exporting an edit plan.'); return; }
    try {
      setBusy('Building edit plan…');
      const uri = `${FileSystem.documentDirectory}sowa-cut-${Date.now()}.json`;
      await FileSystem.writeAsStringAsync(uri, JSON.stringify(editPlan(), null, 2));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/json' });
      else say(`Saved edit plan to ${uri}`);
    } catch (e: any) { say(`Export failed: ${e?.message ?? e}`); } finally { setBusy(''); }
  };

  const exportFrame = async () => {
    if (!previewClip) { say('Import a clip first — the frame export captures the preview.'); return; }
    try {
      setBusy('Capturing preview frame…');
      const uri = await captureRef(previewRef, { format: 'png', quality: 1 });
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (perm.granted) {
        await MediaLibrary.saveToLibraryAsync(uri);
        say('Preview frame (with filter + text) saved to your photos.');
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png' });
        say('Frame captured — shared instead (photo permission denied).');
      }
    } catch (e: any) {
      say(`Frame export failed: ${e?.message ?? e}. Video surfaces sometimes block capture in Expo Go — pause on a photo clip and retry.`);
    } finally { setBusy(''); }
  };

  const saveClipToGallery = async () => {
    if (!selected) { say('Select a clip first.'); return; }
    if (/^https?:/.test(selected.uri)) { say('Sample clips stream from the web — import your own clip to save it to the gallery.'); return; }
    try {
      setBusy('Saving clip…');
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) { say('Photo permission denied — cannot save to gallery.'); return; }
      await MediaLibrary.saveToLibraryAsync(selected.uri);
      say(`Saved original “${selected.name}” to your gallery (untrimmed — rendering trims needs the native build).`);
    } catch (e: any) { say(`Save failed: ${e?.message ?? e}`); } finally { setBusy(''); }
  };

  const shareSelectedClip = async () => {
    if (!selected) { say('Select a clip first.'); return; }
    if (/^https?:/.test(selected.uri)) { say('Sample clips are web links — import your own clip to share the file.'); return; }
    try {
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(selected.uri);
      else say('Sharing is not available on this device.');
    } catch (e: any) { say(`Share failed: ${e?.message ?? e}`); }
  };

  /* ----- preview filter math ----- */
  const filterStyle = (c: Clip) => {
    const f = FILTERS[c.filter] ?? FILTERS.None;
    const b = 1 + f.b + c.brightness + c.enhance * 0.05;
    const ct = 1 + f.c + c.contrast + c.sharpen * 0.15 + c.enhance * 0.08;
    const s = Math.max(0, 1 + f.s + c.saturation + c.enhance * 0.1);
    return { filter: [{ brightness: b }, { contrast: ct }, { saturate: s }] } as any;
  };
  const tintFor = (c: Clip) => {
    const f = FILTERS[c.filter] ?? FILTERS.None;
    const warm = clamp(f.w + c.warmth, -1, 1);
    if (f.tintA > 0) return { color: f.tint, opacity: f.tintA };
    if (warm > 0.05) return { color: '#ff9a3c', opacity: warm * 0.16 };
    if (warm < -0.05) return { color: '#3c8cff', opacity: -warm * 0.16 };
    return { color: '#000000', opacity: 0 };
  };

  const ratio = ASPECTS.find((a) => a.key === aspect)?.ratio ?? 9 / 16;
  const pc = previewClip;
  const tint = pc ? tintFor(pc) : { color: '#000', opacity: 0 };

  const PANELS: { key: Panel; icon: IconName; label: string }[] = [
    { key: 'edit', icon: 'cut-outline', label: 'Edit' },
    { key: 'text', icon: 'text-outline', label: 'Text' },
    { key: 'filter', icon: 'color-filter-outline', label: 'Filter' },
    { key: 'enhance', icon: 'sparkles-outline', label: 'Enhance' },
    { key: 'ai', icon: 'flash-outline', label: 'AI' },
    { key: 'export', icon: 'share-outline', label: 'Export' },
  ];

  return (
    <SafeAreaProvider>
      <SafeAreaView style={st.root} edges={['top', 'left', 'right']}>
        <StatusBar style="light" />
        {/* header */}
        <View style={st.header}>
          <View style={{ flex: 1 }}>
            <Text style={st.logo}>Sowa <Text style={{ color: C.accent }}>Cut</Text></Text>
            <Text style={st.logoSub}>EXPO GO TEST BUILD</Text>
          </View>
          <Btn icon="folder-open-outline" label="Projects" small
            active={panel === 'projects'} onPress={() => setPanel(panel === 'projects' ? 'edit' : 'projects')} />
          <Btn icon="save-outline" label="Save" small onPress={saveProject} />
          <Btn icon="share-outline" label="Export" small primary onPress={() => setPanel('export')} />
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }}
          keyboardShouldPersistTaps="handled">
          {/* preview */}
          <View style={st.previewWrap}>
            <View ref={previewRef} collapsable={false}
              style={[st.preview, {
                aspectRatio: ratio,
                width: aspect === '9:16' ? '62%' : aspect === '4:5' ? '82%' : '100%',
              }]}>
              {pc?.kind === 'video' && (
                <VideoView player={player} style={[StyleSheet.absoluteFill, filterStyle(pc)]}
                  nativeControls={false} contentFit="cover" />
              )}
              {pc?.kind === 'photo' && (
                <Image source={{ uri: pc.uri }} resizeMode="cover"
                  style={[StyleSheet.absoluteFill, filterStyle(pc)]} />
              )}
              {!pc && (
                <View style={st.emptyPreview}>
                  <MaterialCommunityIcons name="movie-open-outline" size={52} color={C.dim} />
                  <Text style={st.emptyTitle}>Cut something{'\n'}<Text style={{ color: C.accent }}>worth watching.</Text></Text>
                  <Text style={st.sub}>Import a video or photo to start your timeline.</Text>
                </View>
              )}
              {!!pc && tint.opacity > 0 && (
                <View pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { backgroundColor: tint.color, opacity: tint.opacity }]} />
              )}
              {!!pc && pc.denoise > 0 && (
                <View pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: pc.denoise * 0.05 }]} />
              )}
              {texts.map((t) => (
                <Pressable key={t.id} onPress={() => { setSelTextId(t.id); setPanel('text'); }}
                  style={[st.textOverlay, { top: `${t.y * 100}%` }]}>
                  <Text style={{
                    color: t.color, fontSize: t.size, fontWeight: '800', textAlign: 'center',
                    paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden',
                    backgroundColor: t.bg ? 'rgba(0,0,0,0.55)' : 'transparent',
                  }}>{t.text}</Text>
                </Pressable>
              ))}
              {!!pc && (
                <View style={st.previewBadge}>
                  <Ionicons name={pc.kind === 'video' ? 'videocam-outline' : 'image-outline'} size={13} color={C.text} />
                  <Text style={st.badgeText} numberOfLines={1}>{pc.name} · {pc.filter}</Text>
                </View>
              )}
            </View>
          </View>

          {/* transport */}
          <View style={st.transport}>
            <Btn icon="play-skip-back-outline" onPress={() => seekTimeline(0)} disabled={!clips.length} />
            <Pressable onPress={togglePlay} accessibilityRole="button"
              accessibilityLabel={playing ? 'Pause' : 'Play timeline'}
              style={({ pressed }) => [st.playBtn, pressed && { opacity: 0.8 }]}>
              <Ionicons name={playing ? 'pause' : 'play'} size={26} color={C.onAccent} />
            </Pressable>
            <Btn icon="play-skip-forward-outline" onPress={() => seekTimeline(Math.max(0, total - 0.05))} disabled={!clips.length} />
            <Text style={st.timeText}>{fmt(playhead)} / {fmt(total)}</Text>
            <View style={{ flex: 1 }} />
            <Btn icon="add-circle-outline" label="Import" primary onPress={importMedia} />
          </View>
          <View style={{ paddingHorizontal: 16 }}>
            <Slider icon="git-commit-outline" label="Playhead" value={playhead}
              min={0} max={Math.max(0.1, total)} format={fmt}
              onChange={(v) => seekTimeline(v)} />
          </View>

          {!!busy && (
            <View style={st.noticeRow}>
              <ActivityIndicator color={C.accent} size="small" />
              <Text style={[st.noticeText, { color: C.text }]}>{busy}</Text>
            </View>
          )}
          {!!notice && !busy && (
            <View style={st.noticeRow}>
              <Ionicons name="information-circle-outline" size={17} color={C.accent} />
              <Text style={st.noticeText}>{notice}</Text>
              <Pressable onPress={() => setNotice('')} accessibilityLabel="Dismiss message" style={{ padding: 4 }}>
                <Ionicons name="close" size={16} color={C.dim} />
              </Pressable>
            </View>
          )}

          {/* timeline */}
          <View style={st.timelineHead}>
            <Ionicons name="film-outline" size={17} color={C.accent} />
            <Text style={st.h2}>Timeline</Text>
            <Text style={st.sub}>{clips.length} clip{clips.length === 1 ? '' : 's'} · {fmt(total)}</Text>
            <View style={{ flex: 1 }} />
            <Btn icon="flask-outline" label="Sample" small onPress={addSample} />
          </View>
          {clips.length === 0 ? (
            <View style={st.emptyTimeline}>
              <Ionicons name="add-circle-outline" size={22} color={C.dim} />
              <Text style={st.sub}>No clips yet. Tap Import for your videos/photos, or Sample to test with demo media.</Text>
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
              contentContainerStyle={st.timelineRow}>
              {clips.map((c, i) => {
                const w = clamp(clipLen(c) * 26, 64, 190);
                const isSel = selected?.id === c.id;
                const isCur = curClip?.id === c.id;
                return (
                  <Pressable key={c.id}
                    onPress={() => {
                      setSelectedId(c.id);
                      let acc = 0;
                      for (const x of clips) { if (x.id === c.id) break; acc += clipLen(x); }
                      setPlayhead(acc + 0.001);
                    }}
                    style={[st.clipCard, { width: w }, isSel && st.clipSel]}>
                    {c.thumb ? (
                      <Image source={{ uri: c.thumb }} style={st.clipThumb} resizeMode="cover" />
                    ) : (
                      <View style={[st.clipThumb, st.clipThumbEmpty]}>
                        <Ionicons name={c.kind === 'video' ? 'videocam-outline' : 'image-outline'} size={22} color={C.dim} />
                      </View>
                    )}
                    {isCur && <View style={st.curDot} />}
                    <Text style={st.clipName} numberOfLines={1}>{i + 1}. {c.name}</Text>
                    <Text style={st.clipMeta}>{fmt(clipLen(c))} · {c.speed}×{c.muted ? ' · muted' : ''}</Text>
                  </Pressable>
                );
              })}
              <Pressable onPress={importMedia} style={[st.clipCard, st.addCard]} accessibilityLabel="Add more clips">
                <Ionicons name="add" size={26} color={C.accent} />
                <Text style={[st.clipMeta, { color: C.accent }]}>Add</Text>
              </Pressable>
            </ScrollView>
          )}

          {/* panel tabs */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}
            contentContainerStyle={st.tabRow}>
            {PANELS.map((p) => (
              <Btn key={p.key} icon={p.icon} label={p.label}
                active={panel === p.key} onPress={() => setPanel(p.key)} />
            ))}
          </ScrollView>

          <View style={st.panel}>
            {panel === 'edit' && (
              <View>
                <SectionTitle icon="cut-outline" title="Edit clip"
                  sub={selected ? `“${selected.name}” · source ${fmt(selected.duration)}${selected.width ? ` · ${selected.width}×${selected.height}` : ''}` : 'Select a clip on the timeline.'} />
                <View style={st.rowWrap}>
                  <Btn icon="cloud-upload-outline" label="Import media" primary onPress={importMedia} />
                  <Btn icon="flask-outline" label="Add sample" onPress={addSample} />
                </View>
                {!!selected && (
                  <>
                    <Slider icon="play-outline" label="Trim start" value={selected.start}
                      min={0} max={Math.max(0.1, selected.end - 0.2)} format={fmt}
                      onChange={(v) => patchClip(selected.id, { start: clamp(v, 0, selected.end - 0.2) })} />
                    <Slider icon="stop-outline" label="Trim end" value={selected.end}
                      min={selected.start + 0.2} max={selected.kind === 'photo' ? 10 : selected.duration} format={fmt}
                      onChange={(v) => patchClip(selected.id, { end: clamp(v, selected.start + 0.2, selected.kind === 'photo' ? 10 : selected.duration) })} />
                    <View style={st.rowWrap}>
                      <Btn icon="cut-outline" label="Split" small onPress={splitSelected} />
                      <Btn icon="copy-outline" label="Duplicate" small onPress={duplicateSelected} />
                      <Btn icon="arrow-back-outline" label="Move left" small onPress={() => moveSelected(-1)} />
                      <Btn icon="arrow-forward-outline" label="Move right" small onPress={() => moveSelected(1)} />
                      <Btn icon="trash-outline" label="Delete" small danger onPress={deleteSelected} />
                    </View>
                    <Slider icon="speedometer-outline" label="Speed" value={selected.speed}
                      min={0.25} max={3} format={(v) => `${v.toFixed(2)}×`}
                      onChange={(v) => patchClip(selected.id, { speed: Math.round(v * 20) / 20 })} />
                    <View style={st.rowWrap}>
                      {[0.5, 1, 1.5, 2].map((s) => (
                        <Btn key={s} icon="timer-outline" label={`${s}×`} small
                          active={selected.speed === s}
                          onPress={() => patchClip(selected.id, { speed: s })} />
                      ))}
                    </View>
                    <Slider icon="volume-high-outline" label="Volume" value={selected.volume}
                      min={0} max={1} format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patchClip(selected.id, { volume: v, muted: v === 0 })} />
                    <View style={st.rowWrap}>
                      <Btn icon={selected.muted ? 'volume-mute-outline' : 'volume-high-outline'}
                        label={selected.muted ? 'Unmute' : 'Mute'} small active={selected.muted}
                        onPress={() => patchClip(selected.id, selected.muted
                          ? { muted: false, volume: Math.max(0.8, selected.volume) }
                          : { muted: true })} />
                    </View>
                  </>
                )}
                <SectionTitle icon="resize-outline" title="Canvas / aspect ratio" />
                <View style={st.rowWrap}>
                  {ASPECTS.map((a) => (
                    <Btn key={a.key} icon={a.icon as IconName} label={a.label} small
                      active={aspect === a.key}
                      onPress={() => { setAspect(a.key); say(`Canvas ${a.label}. Preview reframed (cover crop).`); }} />
                  ))}
                </View>
              </View>
            )}

            {panel === 'text' && (
              <View>
                <SectionTitle icon="text-outline" title="Text overlay"
                  sub="Shows over the whole timeline in this test build. Tap text on the preview to select it." />
                <View style={st.inputRow}>
                  <Ionicons name="create-outline" size={18} color={C.dim} />
                  <TextInput style={st.input} value={textDraft} onChangeText={setTextDraft}
                    placeholder="Type your caption…" placeholderTextColor={C.dim}
                    onSubmitEditing={addText} returnKeyType="done" />
                  <Btn icon="add-circle-outline" label="Add" primary small onPress={addText} />
                </View>
                {texts.length === 0 && <Text style={st.sub}>No text yet — add a title or caption above.</Text>}
                <View style={st.rowWrap}>
                  {texts.map((t) => (
                    <Btn key={t.id} icon="text-outline" label={t.text.slice(0, 18)} small
                      active={selText?.id === t.id} onPress={() => setSelTextId(t.id)} />
                  ))}
                </View>
                {!!selText && (
                  <>
                    <View style={st.inputRow}>
                      <Ionicons name="pencil-outline" size={18} color={C.dim} />
                      <TextInput style={st.input} value={selText.text}
                        onChangeText={(v) => patchText(selText.id, { text: v })}
                        placeholder="Overlay text" placeholderTextColor={C.dim} />
                    </View>
                    <Slider icon="expand-outline" label="Size" value={selText.size} min={14} max={56}
                      format={(v) => `${Math.round(v)}pt`}
                      onChange={(v) => patchText(selText.id, { size: Math.round(v) })} />
                    <Slider icon="swap-vertical-outline" label="Position" value={selText.y} min={0.02} max={0.88}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patchText(selText.id, { y: v })} />
                    <View style={st.rowWrap}>
                      <Btn icon="arrow-up-outline" label="Top" small onPress={() => patchText(selText.id, { y: 0.06 })} />
                      <Btn icon="remove-outline" label="Middle" small onPress={() => patchText(selText.id, { y: 0.45 })} />
                      <Btn icon="arrow-down-outline" label="Bottom" small onPress={() => patchText(selText.id, { y: 0.8 })} />
                      <Btn icon={selText.bg ? 'square' : 'square-outline'}
                        label={selText.bg ? 'Backdrop on' : 'Backdrop off'} small active={selText.bg}
                        onPress={() => patchText(selText.id, { bg: !selText.bg })} />
                      <Btn icon="trash-outline" label="Delete text" small danger
                        onPress={() => { setTexts((ts) => ts.filter((t) => t.id !== selText.id)); say('Text deleted.'); }} />
                    </View>
                    <View style={st.rowWrap}>
                      {TEXT_COLORS.map((col) => (
                        <Pressable key={col} accessibilityLabel={`Text color ${col}`}
                          onPress={() => patchText(selText.id, { color: col })}
                          style={[st.swatch, { backgroundColor: col },
                            selText.color === col && { borderColor: C.accent, borderWidth: 3 }]} />
                      ))}
                    </View>
                  </>
                )}
              </View>
            )}

            {panel === 'filter' && (
              <View>
                <SectionTitle icon="color-filter-outline" title="Filters & color"
                  sub={selected ? `Live preview on “${selected.name}”. Values are saved into the edit plan for the native render.` : 'Select a clip first.'} />
                {!!selected && (
                  <>
                    <View style={st.rowWrap}>
                      {Object.keys(FILTERS).map((name) => (
                        <Btn key={name} icon="color-wand-outline" label={name} small
                          active={selected.filter === name}
                          onPress={() => patchClip(selected.id, { filter: name })} />
                      ))}
                    </View>
                    <Slider icon="sunny-outline" label="Brightness" value={selected.brightness} min={-0.5} max={0.5}
                      onChange={(v) => patchClip(selected.id, { brightness: v })} />
                    <Slider icon="contrast-outline" label="Contrast" value={selected.contrast} min={-0.5} max={0.5}
                      onChange={(v) => patchClip(selected.id, { contrast: v })} />
                    <Slider icon="color-palette-outline" label="Saturation" value={selected.saturation} min={-1} max={1}
                      onChange={(v) => patchClip(selected.id, { saturation: v })} />
                    <Slider icon="thermometer-outline" label="Warmth" value={selected.warmth} min={-1} max={1}
                      format={(v) => (v > 0.05 ? 'warm' : v < -0.05 ? 'cool' : 'neutral')}
                      onChange={(v) => patchClip(selected.id, { warmth: v })} />
                    <View style={st.rowWrap}>
                      <Btn icon="refresh-outline" label="Reset color" small
                        onPress={() => patchClip(selected.id, { filter: 'None', brightness: 0, contrast: 0, saturation: 0, warmth: 0 })} />
                      <Btn icon="layers-outline" label="Apply to all clips" small
                        onPress={() => {
                          setClips((cs) => cs.map((c) => ({
                            ...c, filter: selected.filter, brightness: selected.brightness,
                            contrast: selected.contrast, saturation: selected.saturation, warmth: selected.warmth,
                          })));
                          say('Color applied to every clip.');
                        }} />
                    </View>
                  </>
                )}
              </View>
            )}

            {panel === 'enhance' && (
              <View>
                <SectionTitle icon="sparkles-outline" title="Enhance"
                  sub="Preview is an approximation (contrast/sharpness lift). Full denoise, stabilise and upscale run in the native render — your slider values travel in the edit plan." />
                {!!selected && (
                  <>
                    <Slider icon="sparkles-outline" label="Enhance" value={selected.enhance} min={0} max={1}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patchClip(selected.id, { enhance: v })} />
                    <Slider icon="scan-outline" label="Sharpen" value={selected.sharpen} min={0} max={1}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patchClip(selected.id, { sharpen: v })} />
                    <Slider icon="water-outline" label="Denoise" value={selected.denoise} min={0} max={1}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patchClip(selected.id, { denoise: v })} />
                    <Slider icon="hand-left-outline" label="Stabilize" value={selected.stabilize} min={0} max={1}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => patchClip(selected.id, { stabilize: v })} />
                    <View style={st.rowWrap}>
                      <Btn icon="flash-outline" label="Auto enhance" small primary
                        onPress={() => {
                          const lowRes = selected.width > 0 && selected.width < 1280;
                          patchClip(selected.id, {
                            enhance: lowRes ? 0.8 : 0.5, sharpen: lowRes ? 0.7 : 0.4,
                            denoise: 0.35, stabilize: selected.kind === 'video' ? 0.5 : 0,
                          });
                          say(lowRes ? 'Auto enhance: stronger settings (clip is under 720p wide).' : 'Auto enhance applied.');
                        }} />
                      <Btn icon="layers-outline" label="Apply to all" small
                        onPress={() => {
                          setClips((cs) => cs.map((c) => ({
                            ...c, enhance: selected.enhance, sharpen: selected.sharpen,
                            denoise: selected.denoise, stabilize: selected.stabilize,
                          })));
                          say('Enhance settings applied to every clip.');
                        }} />
                      <Btn icon="refresh-outline" label="Reset" small
                        onPress={() => patchClip(selected.id, { enhance: 0, sharpen: 0, denoise: 0, stabilize: 0 })} />
                    </View>
                  </>
                )}
              </View>
            )}

            {panel === 'ai' && (
              <View>
                <SectionTitle icon="flash-outline" title="AI Auto Edit"
                  sub="Real on-device logic, no cloud: trims long clips to their middle, hooks with your highest-resolution clip, sets canvas from orientation, paces speed, normalises volume, applies filter + enhance, adds a title. It cannot see faces, speech or scenes in Expo Go — that analysis lives in the native build." />
                <View style={st.rowWrap}>
                  <Btn icon="phone-portrait-outline" label="Reel cut" primary onPress={() => runAiAutoEdit('reel')} />
                  <Btn icon="flash-outline" label="Punchy" onPress={() => runAiAutoEdit('punchy')} />
                  <Btn icon="leaf-outline" label="Clean" onPress={() => runAiAutoEdit('clean')} />
                  {!!undoSnap && <Btn icon="arrow-undo-outline" label="Undo AI" danger onPress={undoAi} />}
                </View>
                {aiReport.length > 0 && (
                  <View style={{ marginTop: 10, gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Ionicons name="checkmark-circle-outline" size={17} color={C.accent} />
                      <Text style={st.h2}>What it changed</Text>
                    </View>
                    {aiReport.map((r, i) => (
                      <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
                        <Ionicons name="chevron-forward" size={14} color={C.dim} style={{ marginTop: 3 }} />
                        <Text style={[st.sub, { flex: 1, marginTop: 0 }]}>{r}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}

            {panel === 'export' && (
              <View>
                <SectionTitle icon="share-outline" title="Export"
                  sub={`${projectName} · ${aspect} · ${clips.length} clips · ${fmt(total)} timeline`} />
                <View style={st.nativeNote}>
                  <Ionicons name="phone-portrait-outline" size={20} color={C.accent} />
                  <Text style={[st.sub, { flex: 1, marginTop: 0 }]}>
                    Expo Go cannot render a finished MP4 (no FFmpeg/Media3 encoder in the sandbox).
                    Full video export — trims, filters, text and enhance baked in — runs in the
                    native Sowa Cut build. Everything below works right now:
                  </Text>
                </View>
                <View style={{ gap: 8, marginTop: 10 }}>
                  <Btn icon="document-text-outline" label="Share edit plan (JSON for native render)" primary onPress={shareEditPlan} />
                  <Btn icon="camera-outline" label="Export preview frame (filter + text) to photos" onPress={exportFrame} />
                  <Btn icon="images-outline" label="Save selected original clip to gallery" onPress={saveClipToGallery} />
                  <Btn icon="share-social-outline" label="Share selected clip file" onPress={shareSelectedClip} />
                  <Btn icon="save-outline" label="Save project on this phone" onPress={saveProject} />
                </View>
              </View>
            )}

            {panel === 'projects' && (
              <View>
                <SectionTitle icon="folder-open-outline" title="Projects"
                  sub="Saved locally on this phone (AsyncStorage). Autosave restores your last session automatically." />
                <View style={st.inputRow}>
                  <Ionicons name="create-outline" size={18} color={C.dim} />
                  <TextInput style={st.input} value={projectName} onChangeText={setProjectName}
                    placeholder="Project name" placeholderTextColor={C.dim} />
                  <Btn icon="save-outline" label="Save" primary small onPress={saveProject} />
                </View>
                <View style={st.rowWrap}>
                  <Btn icon="add-circle-outline" label="New project" small onPress={newProject} />
                </View>
                {projects.length === 0 && <Text style={st.sub}>No saved projects yet. Name this cut and tap Save.</Text>}
                {projects.map((p) => (
                  <View key={p.id} style={st.projectRow}>
                    <Ionicons name="film-outline" size={20} color={C.accent} />
                    <View style={{ flex: 1 }}>
                      <Text style={st.projectName} numberOfLines={1}>{p.name}</Text>
                      <Text style={st.clipMeta}>
                        {p.clips.length} clips · {p.aspect} · {new Date(p.savedAt).toLocaleString()}
                      </Text>
                    </View>
                    <Btn icon="folder-open-outline" label="Open" small onPress={() => loadProject(p)} />
                    <Btn icon="trash-outline" small danger onPress={() => deleteProject(p.id)} />
                  </View>
                ))}
              </View>
            )}
          </View>

          <Text style={st.footer}>
            Sowa Cut test build · Expo Go · Full MP4 render in the native build
          </Text>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  logo: { color: C.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.5 },
  logoSub: { color: C.dim, fontSize: 10, fontWeight: '700', letterSpacing: 1.5 },
  h2: { color: C.text, fontSize: 17, fontWeight: '800' },
  sub: { color: C.dim, fontSize: 13, lineHeight: 19, marginTop: 4 },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: C.surface2, borderRadius: 999, paddingHorizontal: 14, minHeight: 42,
  },
  btnSmall: { minHeight: 36, paddingHorizontal: 11 },
  btnLabel: { fontSize: 14, fontWeight: '700' },
  previewWrap: { paddingHorizontal: 16, alignItems: 'center' },
  preview: {
    width: '100%', backgroundColor: C.surface, borderRadius: 20, overflow: 'hidden',
    alignSelf: 'center',
  },
  emptyPreview: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  emptyTitle: { color: C.text, fontSize: 30, lineHeight: 34, fontWeight: '800', textAlign: 'center', letterSpacing: -0.5 },
  previewBadge: {
    position: 'absolute', left: 10, top: 10, flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, maxWidth: '85%',
  },
  badgeText: { color: C.text, fontSize: 12, fontWeight: '700' },
  textOverlay: { position: 'absolute', left: 12, right: 12, alignItems: 'center' },
  transport: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  playBtn: {
    width: 54, height: 54, borderRadius: 999, backgroundColor: C.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  timeText: { color: C.text, fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  noticeRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 10,
    backgroundColor: C.surface, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10,
  },
  noticeText: { color: C.dim, fontSize: 13, lineHeight: 18, flex: 1 },
  timelineHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, marginTop: 16 },
  emptyTimeline: {
    marginHorizontal: 16, marginTop: 10, backgroundColor: C.surface, borderRadius: 20,
    padding: 16, flexDirection: 'row', gap: 10, alignItems: 'center',
  },
  timelineRow: { paddingHorizontal: 16, paddingTop: 10, gap: 8 },
  clipCard: { backgroundColor: C.surface, borderRadius: 16, padding: 6, borderWidth: 2, borderColor: 'transparent' },
  clipSel: { borderColor: C.accent },
  clipThumb: { width: '100%', height: 56, borderRadius: 10, backgroundColor: C.surface2 },
  clipThumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  curDot: {
    position: 'absolute', top: 12, right: 12, width: 9, height: 9, borderRadius: 999,
    backgroundColor: C.accent,
  },
  clipName: { color: C.text, fontSize: 12, fontWeight: '700', marginTop: 6 },
  clipMeta: { color: C.dim, fontSize: 11, marginTop: 2 },
  addCard: { width: 72, alignItems: 'center', justifyContent: 'center', minHeight: 108 },
  tabRow: { paddingHorizontal: 16, paddingTop: 16, gap: 8 },
  panel: { marginHorizontal: 16, marginTop: 12, backgroundColor: C.surface, borderRadius: 20, padding: 16 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 42 },
  sliderLabel: { color: C.text, fontSize: 13, fontWeight: '700', width: 82 },
  sliderTrack: { flex: 1, height: 28, justifyContent: 'center' },
  sliderBase: { position: 'absolute', left: 0, right: 0, height: 5, borderRadius: 999, backgroundColor: C.border },
  sliderFill: { position: 'absolute', left: 0, height: 5, borderRadius: 999, backgroundColor: C.accent },
  sliderKnob: {
    position: 'absolute', width: 20, height: 20, borderRadius: 999, marginLeft: -10,
    backgroundColor: C.text, borderWidth: 2, borderColor: C.bg,
  },
  sliderVal: { color: C.dim, fontSize: 12, fontWeight: '700', width: 52, textAlign: 'right', fontVariant: ['tabular-nums'] },
  inputRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.surface2,
    borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, marginVertical: 6,
  },
  input: { flex: 1, color: C.text, fontSize: 15, minHeight: 40 },
  swatch: { width: 38, height: 38, borderRadius: 999, borderWidth: 1, borderColor: C.border },
  nativeNote: {
    flexDirection: 'row', gap: 10, backgroundColor: C.surface2, borderRadius: 16, padding: 12,
  },
  projectRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: C.border,
  },
  projectName: { color: C.text, fontSize: 15, fontWeight: '700' },
  footer: { color: C.dim, fontSize: 11, textAlign: 'center', marginTop: 18, paddingHorizontal: 24 },
});
