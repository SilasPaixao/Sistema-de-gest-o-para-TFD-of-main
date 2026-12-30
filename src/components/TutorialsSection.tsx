/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { BookOpen, Play, Plus, Pencil, Trash2, X, Upload, Video, Loader2, Save, ArrowLeft } from 'lucide-react';
import { User as UserType } from '../types.js';

interface TutorialItem {
  id: string;
  title: string;
  fileName: string;
  contentType: string;
  createdAt: string;
  updatedAt: string;
}

interface Props { currentUser: UserType; }

const readFileAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(new Error('Não foi possível ler o vídeo selecionado.'));
  reader.readAsDataURL(file);
});

export default function TutorialsSection({ currentUser }: Props) {
  const isAdmin = currentUser.profile === 'Administrador';
  const userId = currentUser.token || currentUser.id;
  const [tutorials, setTutorials] = useState<TutorialItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newFile, setNewFile] = useState<File | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [replacementFile, setReplacementFile] = useState<File | null>(null);
  const [playing, setPlaying] = useState<TutorialItem | null>(null);
  const [videoUrl, setVideoUrl] = useState('');

  const headers = { 'x-user-id': userId };

  const loadTutorials = async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/tutorials', { headers });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível carregar os tutoriais.');
      setTutorials(data);
    } catch (err: any) {
      setError(err.message || 'Falha ao carregar tutoriais.');
    } finally { setLoading(false); }
  };

  useEffect(() => { loadTutorials(); }, [currentUser.id]);
  useEffect(() => () => { if (videoUrl) URL.revokeObjectURL(videoUrl); }, [videoUrl]);

  const openTutorial = async (tutorial: TutorialItem) => {
    setError(''); setSuccess(''); setBusy(true);
    try {
      const response = await fetch(`/api/tutorials/${tutorial.id}/video`, { headers });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Não foi possível carregar o vídeo.');
      }
      const blob = await response.blob();
      const nextUrl = URL.createObjectURL(blob);
      setVideoUrl(old => { if (old) URL.revokeObjectURL(old); return nextUrl; });
      setPlaying(tutorial);
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };

  const createTutorial = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newTitle.trim() || !newFile) { setError('Informe o título e selecione o vídeo.'); return; }
    if (!newFile.type.startsWith('video/')) { setError('Selecione um arquivo de vídeo.'); return; }
    if (newFile.size > 180 * 1024 * 1024) { setError('O vídeo deve ter até 180 MB.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const fileData = await readFileAsDataUrl(newFile);
      const response = await fetch('/api/tutorials', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: newTitle.trim(), fileName: newFile.name, contentType: newFile.type, fileData }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível salvar o tutorial.');
      setNewTitle(''); setNewFile(null);
      const input = document.getElementById('tutorial-new-video') as HTMLInputElement | null; if (input) input.value = '';
      setSuccess('Tutorial adicionado com sucesso.'); await loadTutorials();
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };

  const startEdit = (tutorial: TutorialItem) => { setEditingId(tutorial.id); setEditTitle(tutorial.title); setReplacementFile(null); setError(''); setSuccess(''); };

  const saveEdit = async (tutorial: TutorialItem) => {
    if (!editTitle.trim()) { setError('O título do tutorial é obrigatório.'); return; }
    if (replacementFile && !replacementFile.type.startsWith('video/')) { setError('Selecione um arquivo de vídeo.'); return; }
    if (replacementFile && replacementFile.size > 180 * 1024 * 1024) { setError('O vídeo deve ter até 180 MB.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const body: any = { title: editTitle.trim() };
      if (replacementFile) { body.fileName = replacementFile.name; body.fileData = await readFileAsDataUrl(replacementFile); }
      const response = await fetch(`/api/tutorials/${tutorial.id}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível atualizar o tutorial.');
      setEditingId(null); setReplacementFile(null); setSuccess('Tutorial atualizado com sucesso.'); await loadTutorials();
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };

  const deleteTutorial = async (tutorial: TutorialItem) => {
    if (!window.confirm(`Deseja apagar o tutorial "${tutorial.title}" e o vídeo armazenado?`)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const response = await fetch(`/api/tutorials/${tutorial.id}`, { method: 'DELETE', headers });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível apagar o tutorial.');
      if (playing?.id === tutorial.id) { setPlaying(null); setVideoUrl(''); }
      setSuccess('Tutorial apagado com sucesso.'); await loadTutorials();
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  };

  if (playing) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wider text-blue-600">Tutorial</p><h2 className="text-lg font-bold text-slate-800 truncate">{playing.title}</h2></div>
          <button onClick={() => { setPlaying(null); setVideoUrl(''); }} className="shrink-0 inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100"><ArrowLeft className="w-4 h-4" /> Voltar</button>
        </div>
        <div className="bg-slate-950 p-2 sm:p-5"><video key={videoUrl} src={videoUrl} controls playsInline className="mx-auto w-full max-h-[72vh] rounded-lg bg-black" /></div>
        <div className="px-5 py-3 text-xs text-slate-500">{playing.fileName}</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3"><div className="rounded-xl bg-blue-50 p-3 text-blue-700"><BookOpen className="w-6 h-6" /></div><div><h1 className="text-xl font-bold text-slate-800">Tutoriais</h1><p className="text-sm text-slate-500">Vídeos de orientação e treinamento do sistema TFD.</p></div></div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {success && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{success}</div>}

      {isAdmin && <form onSubmit={createTutorial} className="rounded-2xl border border-blue-100 bg-blue-50/40 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><Plus className="w-4 h-4 text-blue-600" /> Adicionar tópico de tutorial</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">Título do tópico</span><input value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="Ex.: Como cadastrar uma viagem" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500" /></label>
          <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">Vídeo tutorial</span><input id="tutorial-new-video" type="file" accept="video/*" onChange={e => setNewFile(e.target.files?.[0] || null)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-semibold" /><span className="mt-1 block text-[11px] text-slate-400">Tamanho máximo: 180 MB.</span></label>
        </div>
        <button disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"><Upload className="w-4 h-4" /> {busy ? 'Enviando...' : 'Adicionar tutorial'}</button>
      </form>}

      <section className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">Tópicos disponíveis</h2><span className="text-xs text-slate-400">{tutorials.length} {tutorials.length === 1 ? 'tutorial' : 'tutoriais'}</span></div>
        {loading ? <div className="flex items-center gap-2 py-8 justify-center text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Carregando tópicos...</div> : tutorials.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center"><Video className="mx-auto mb-3 h-8 w-8 text-slate-300" /><p className="text-sm font-semibold text-slate-600">Ainda não há tutoriais cadastrados.</p><p className="mt-1 text-xs text-slate-400">Os tópicos adicionados aparecerão aqui.</p></div> : <div className="space-y-2">
          {tutorials.map((tutorial, index) => <div key={tutorial.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            {editingId === tutorial.id ? <div className="space-y-3"><label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Título do tópico</span><input value={editTitle} onChange={e => setEditTitle(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label><label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Substituir vídeo (se desejar)</span><input type="file" accept="video/*" onChange={e => setReplacementFile(e.target.files?.[0] || null)} className="w-full text-xs" /></label><div className="flex flex-wrap gap-2"><button onClick={() => saveEdit(tutorial)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><Save className="w-3.5 h-3.5" /> Salvar alterações</button><button onClick={() => setEditingId(null)} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600"><X className="w-3.5 h-3.5" /> Cancelar</button></div></div> : <div className="flex items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><span className="text-xs font-bold">{String(index + 1).padStart(2, '0')}</span></div><div className="min-w-0 flex-1"><h3 className="truncate text-sm font-bold text-slate-800">{tutorial.title}</h3><p className="truncate text-[11px] text-slate-400">{tutorial.fileName}</p></div><button onClick={() => openTutorial(tutorial)} disabled={busy} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"><Play className="h-3.5 w-3.5" /> Assistir</button>{isAdmin && <><button title="Editar título ou trocar vídeo" onClick={() => startEdit(tutorial)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-blue-600"><Pencil className="h-4 w-4" /></button><button title="Apagar tutorial" onClick={() => deleteTutorial(tutorial)} disabled={busy} className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button></>}</div>}
          </div>)}
        </div>}
      </section>
    </div>
  );
}
