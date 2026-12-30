// People › Import › Documents (30 Dec 2026, HR: "we have everyone's joining form, Form 11, Aadhaar, PAN, bank
// detail and photo as scans: let us put them in, one by one or all together"). HR picks many files at once;
// each is matched to a person and a document type from its name ("Ravi Sharma Aadhaar Card.pdf"), HR fixes
// what was not matched, and they are filed on the people's profiles (the same filing as Add employee's).
import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';
import { useStore } from '../store';
import { ApiError } from '../../services/http';
import { addEmployeeDocument, EMPLOYEE_DOCUMENT_TYPES } from '../../services/hrms';
import { Card, EmptyRow } from '../ui';
import { btn, btnClass, inp } from '../ds';
import * as L from './look';
import { fileProblem, personFromFileName, typeFromFileName, type DocumentType, type FilingPerson } from './documentFiling';

type RowState = 'ready' | 'uploading' | 'done' | 'failed';
type Row = { id: number; file: File; personId: string; type: DocumentType | ''; candidates: FilingPerson[]; how: string; problem?: string; state: RowState; error?: string };

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const personLabel = (p: FilingPerson) => [p.name, p.employeeId && p.employeeId !== '—' ? p.employeeId : '', p.location && p.location !== '—' ? p.location : ''].filter(Boolean).join(' · ');
const select: CSSProperties = { ...inp, height: 38, borderRadius: 10, appearance: 'auto', minWidth: 0, width: '100%' };

export function EmployeeDocumentsImport() {
  const s = useStore();
  const people = useMemo<FilingPerson[]>(() => s.emps.filter((e) => !e.exit?.left).map((e) => ({ id: e.id, name: e.name, employeeId: e.employeeId, location: e.location, fatherName: e.fatherName })), [s.emps]);
  const byLabel = useMemo(() => new Map(people.map((p) => [personLabel(p), p])), [people]);
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const nextId = useRef(1);
  const patch = (id: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));

  const add = (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    setRows((rs) => {
      const have = new Set(rs.map((r) => `${r.file.name}|${r.file.size}`));
      const fresh = list.filter((f) => !have.has(`${f.name}|${f.size}`)).map((file): Row => {
        const m = personFromFileName(file.name, people);
        return { id: nextId.current++, file, personId: m.person?.id ?? '', type: typeFromFileName(file.name) ?? '', candidates: m.candidates, how: m.how, problem: fileProblem(file), state: 'ready' };
      });
      return [...rs, ...fresh];
    });
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); if (!busy) add(e.dataTransfer.files); };

  const todo = rows.filter((r) => r.state !== 'done');
  const ready = todo.filter((r) => r.personId && r.type && !r.problem);
  const needPerson = todo.filter((r) => !r.personId && !r.problem).length;
  const needType = todo.filter((r) => r.personId && !r.type && !r.problem).length;
  const done = rows.filter((r) => r.state === 'done').length;

  const fileAll = async () => {
    if (busy || ready.length === 0) return;
    setBusy(true);
    let ok = 0, failed = 0;
    for (const r of ready) {
      patch(r.id, { state: 'uploading', error: undefined });
      try { await addEmployeeDocument(r.personId, r.type as string, r.file); patch(r.id, { state: 'done' }); ok += 1; }
      catch (e) { patch(r.id, { state: 'failed', error: e instanceof ApiError ? e.message : 'Could not upload' }); failed += 1; }
    }
    setBusy(false);
    s.flash(failed ? `${ok} filed, ${failed} could not be uploaded` : `${ok} ${ok === 1 ? 'document' : 'documents'} filed`, failed ? 'error' : undefined);
    if (ok) void s.reload();
  };

  const tone = (r: Row): { text: string; color: string } => r.state === 'done' ? { text: 'Filed ✓', color: 'var(--ok)' }
    : r.state === 'uploading' ? { text: 'Uploading…', color: 'var(--ink-2)' }
    : r.state === 'failed' ? { text: r.error ?? 'Could not upload', color: 'var(--bad)' }
    : r.problem ? { text: r.problem, color: 'var(--bad)' }
    : !r.personId ? { text: r.how === 'several' ? 'More than one person fits: pick one' : 'Pick the person', color: 'var(--warn)' }
    : !r.type ? { text: 'Pick the document', color: 'var(--warn)' }
    : { text: 'Ready', color: 'var(--ink-2)' };

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <Card padded>
        <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}
          style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', padding: 18, borderRadius: 14, border: `1.5px dashed ${over ? 'var(--accent)' : 'var(--line-2)'}`, background: over ? 'var(--surface-2)' : undefined }}>
          <div style={{ flex: 1, minWidth: 280 }}>
            <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-.01em' }}>File people’s documents</div>
          </div>
          <label className={btnClass('primary')} style={{ ...btn('primary'), opacity: busy ? 0.6 : 1, cursor: busy ? 'default' : 'pointer' }}>
            Choose or drop files
            <input type="file" multiple accept=".pdf,image/*" disabled={busy} style={{ display: 'none' }} onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }} />
          </label>
        </div>
      </Card>

      {rows.length > 0 && (
        <Card style={{ ...L.cardPad }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
            <span style={{ fontSize: 14.5, fontWeight: 600 }}>{rows.length} {rows.length === 1 ? 'file' : 'files'}</span>
            <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>{ready.length} ready</span>
            {needPerson > 0 && <span style={{ fontSize: 13, color: 'var(--warn)' }}>{needPerson} need a person</span>}
            {needType > 0 && <span style={{ fontSize: 13, color: 'var(--warn)' }}>{needType} need a document type</span>}
            {done > 0 && <span style={{ fontSize: 13, color: 'var(--ok)' }}>{done} filed</span>}
            <span style={{ flex: 1 }} />
            <button type="button" disabled={busy} onClick={() => setRows([])} className={btnClass()} style={btn()}>Clear</button>
            <button type="button" disabled={busy || ready.length === 0} onClick={() => void fileAll()} className={btnClass('primary')} style={{ ...btn('primary'), opacity: busy || ready.length === 0 ? 0.6 : 1 }}>
              {busy ? 'Filing…' : `File ${ready.length} ${ready.length === 1 ? 'document' : 'documents'}`}
            </button>
          </div>
          <datalist id="doc-import-people">{people.map((p) => <option key={p.id} value={personLabel(p)} />)}</datalist>
          <div style={{ overflowX: 'auto' }}>
            <table className="lk-t" style={{ ...L.table, minWidth: 860 }}>
              <thead>
                <tr>
                  <th style={{ ...L.th, textAlign: 'left' }}>File</th>
                  <th style={{ ...L.th, textAlign: 'left', width: '32%' }}>Person</th>
                  <th style={{ ...L.th, textAlign: 'left', width: '20%' }}>Document</th>
                  <th style={{ ...L.th, textAlign: 'left', width: '20%' }}>Status</th>
                  <th style={L.th} />
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5}><EmptyRow text="No files yet." /></td></tr>}
                {rows.map((r) => {
                  const person = r.personId ? byId.get(r.personId) : undefined;
                  const locked = busy || r.state === 'done' || r.state === 'uploading';
                  const t = tone(r);
                  return (
                    <tr key={r.id}>
                      <td style={L.td}>
                        <div style={{ ...L.cellName, maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.file.name}>{r.file.name}</div>
                        <div style={L.cellSub}>{size(r.file.size)}</div>
                      </td>
                      <td style={L.td}>
                        {r.candidates.length > 1 && !person ? (
                          <select value="" disabled={locked} onChange={(e) => patch(r.id, { personId: e.target.value })} style={select} aria-label={`Person for ${r.file.name}`}>
                            <option value="">Pick one of {r.candidates.length}</option>
                            {r.candidates.map((p) => <option key={p.id} value={p.id}>{personLabel(p)}{p.fatherName ? ` · Father: ${p.fatherName}` : ''}</option>)}
                          </select>
                        ) : (
                          <input key={person?.id ?? 'none'} list="doc-import-people" defaultValue={person ? personLabel(person) : ''} disabled={locked} placeholder="Type a name or employee ID"
                            aria-label={`Person for ${r.file.name}`} style={{ ...inp, height: 38, borderRadius: 10, width: '100%' }}
                            onChange={(e) => { const hit = byLabel.get(e.target.value); if (hit) patch(r.id, { personId: hit.id }); else if (r.personId) patch(r.id, { personId: '' }); }} />
                        )}
                      </td>
                      <td style={L.td}>
                        <select value={r.type} disabled={locked} onChange={(e) => patch(r.id, { type: e.target.value as DocumentType | '' })} style={select} aria-label={`Document type for ${r.file.name}`}>
                          <option value="">Pick a type</option>
                          {EMPLOYEE_DOCUMENT_TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                      </td>
                      <td style={{ ...L.td, fontSize: 13, color: t.color }}>{t.text}</td>
                      <td style={{ ...L.td, textAlign: 'right' }}>
                        {r.state !== 'done' && r.state !== 'uploading' && <button type="button" disabled={busy} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} className="lk-ghost" style={{ ...L.btnGhost, color: 'var(--ink-3)' }} aria-label={`Remove ${r.file.name}`}>Remove</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
