import { useState } from 'react';
import { Upload, X } from 'lucide-react';

interface Props {
  kind: 'drivers' | 'vehicles';
  userId: string;
  onImported: () => void;
}

const CONFIG = {
  drivers: {
    label: 'motoristas',
    keys: [['nomeCompleto', 'obrigatória'], ['contato', 'opcional']],
    example: [{ nomeCompleto: 'Nome do Motorista', contato: '(00) 00000-0000' }],
    describe: (d: any) => `${d.fullName} — ${d.contact || 'sem contato'}`
  },
  vehicles: {
    label: 'veículos',
    keys: [
      ['tipo', 'Carro de pequeno porte, Carro de grande porte, Passageiro, Micro-ônibus, Ambulância ou Ambulância UTI (vazio: Passageiro)'],
      ['placa', 'pode ficar vazia; placas reais não podem repetir'],
      ['modelo', 'pode ficar vazio'],
      ['marca', 'pode ficar vazia'],
      ['capacidade', 'sem ela, o veículo fica sem vagas até ser preenchida'],
      ['vagasAcamados', 'só ambulâncias (padrão 1)'],
      ['limiteKmTrocaOleo', 'padrão 1000'],
      ['ultimoKmTrocaOleo', 'padrão 0']
    ],
    example: [{ tipo: 'Ambulância', placa: 'ABC1D23', modelo: 'Sprinter', marca: 'Mercedes-Benz', capacidade: 4, vagasAcamados: 1, limiteKmTrocaOleo: 10000, ultimoKmTrocaOleo: 0 }],
    describe: (v: any) => `${v.plate || 'sem placa'} — ${v.brand} ${v.model} (${v.type}, ${v.maxPassengers} lugares)`
  }
};

export default function BatchImport({ kind, userId, onImported }: Props) {
  const cfg = CONFIG[kind];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState<unknown>(null);
  const [items, setItems] = useState<any[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState('');

  const reset = () => { setPayload(null); setItems([]); setErrors([]); setMessage(''); };

  const send = async (body: unknown, preview: boolean) => {
    const response = await fetch(`/api/${kind}/import${preview ? '?preview=1' : ''}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok && !data.errors) throw new Error(data.error || 'Falha no carregamento');
    return { ok: response.ok, items: data.items || [], errors: data.errors || [] };
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    reset();
    setBusy(true);
    try {
      let parsed: unknown;
      try {
        // O Bloco de Notas pode gravar um BOM no início do arquivo
        parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      } catch {
        throw new Error('O arquivo não é um JSON válido.');
      }
      const result = await send(parsed, true);
      setPayload(parsed);
      setItems(result.items);
      setErrors(result.errors);
    } catch (e: any) {
      setErrors([e.message]);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const result = await send(payload, false);
      if (result.ok) {
        reset();
        setMessage(`${result.items.length} ${cfg.label} cadastrados com sucesso.`);
        onImported();
      } else {
        setItems([]);
        setErrors(result.errors);
      }
    } catch (e: any) {
      setErrors([e.message]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" onClick={() => { reset(); setOpen(true); }}
        className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-blue-200 bg-blue-50 text-blue-700 text-sm font-semibold hover:bg-blue-100 cursor-pointer">
        <Upload className="h-4 w-4" /> Carregar em lote
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs text-slate-700">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-slate-900 text-base">Carregar {cfg.label} em lote</h3>
              <button type="button" onClick={() => setOpen(false)} disabled={busy} aria-label="Fechar"><X className="h-5 w-5" /></button>
            </div>

            <div>
              <p className="font-semibold mb-1">Chaves do JSON:</p>
              <ul className="space-y-0.5">
                {cfg.keys.map(([key, rule]) => <li key={key}><code className="font-bold">{key}</code>: {rule}</li>)}
              </ul>
            </div>

            <div>
              <p className="font-semibold mb-1">Exemplo:</p>
              <pre className="bg-slate-50 border border-slate-200 rounded-xl p-3 overflow-x-auto">{JSON.stringify(cfg.example, null, 2)}</pre>
              <a download={`modelo-${cfg.label}.json`} className="text-blue-700 font-bold"
                href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(cfg.example, null, 2))}`}>
                Baixar modelo
              </a>
            </div>

            <input type="file" accept=".json,application/json" disabled={busy}
              onChange={e => { handleFile(e.target.files?.[0]); e.target.value = ''; }} />

            {message && <p className="p-3 rounded-xl bg-emerald-50 text-emerald-700 font-semibold">{message}</p>}

            {errors.length > 0 && (
              <div className="p-3 rounded-xl bg-red-50 text-red-700 space-y-1">
                <p className="font-bold">Nada será gravado até corrigir o arquivo:</p>
                {errors.map((e, i) => <p key={i}>{e}</p>)}
              </div>
            )}

            {items.length > 0 && (
              <div className="space-y-2">
                <p className="font-semibold">Conferência: {items.length} registro(s) válido(s)</p>
                <ul className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {items.map(item => <li key={item.id} className="px-3 py-1.5">{cfg.describe(item)}</li>)}
                </ul>
                <button type="button" onClick={confirm} disabled={busy || errors.length > 0}
                  className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-50">
                  Confirmar cadastro
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
