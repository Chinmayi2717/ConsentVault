import { useState, useEffect, useCallback } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

const LABELS = { name: "Name", email: "Email", masked_id: "Masked ID" };

async function call(path, token, body, method) {
  const res = await fetch("/api" + path, {
    method: method || (body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: body && JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data.detail === "string" ? data.detail
      : data.detail ? "Please check the details you entered." : "Cannot reach the server. Is the backend running?";
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return data;
}

const RULES = {
  name: { test: /^(?=.{2,}$)\p{L}[\p{L}\p{M}]*( +[\p{L}\p{M}]+)*$/u, hint: "Use letters and spaces only, at least 2 characters." },
  email: { test: /^\S+@\S+\.\S+$/, hint: "Email should look like name@demo.test." },
  password: { test: /^.{8,}$/, hint: "Password needs at least 8 characters." },
  id_last4: { test: /^\d{4}$/, hint: "Enter exactly 4 digits, such as 1234." }
};

const INTRO = {
  resident: {
    lead: "You decide who sees your details, and for how long.",
    steps: ["Create a one-time code for an organisation.", "Approve only the details you want to share.", "Take access back whenever you like."]
  },
  organisation: {
    lead: "Request only what you need, with the resident’s permission.",
    steps: ["Get a one-time code from the resident.", "Send a request with your purpose and the details needed.", "View approved details until access expires or is revoked."]
  }
};

function Login({ onLogin }) {
  const [role, setRole] = useState("resident");
  const [isNew, setNew] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ name: "", email: "", password: "", id_last4: String(Math.floor(1000 + Math.random() * 9000)) });
  const [error, setError] = useState("");
  const field = (key, label, type = "text") => {
    const rule = isNew && RULES[key];
    const wrong = rule && f[key] && !rule.test.test(f[key]);
    return (
      <label>{label}<input type={type} required value={f[key]} aria-invalid={!!wrong} onChange={e => setF({ ...f, [key]: e.target.value })} />
        {rule && <small className={wrong ? "no" : ""}>{rule.hint}</small>}</label>
    );
  };
  const pick = r => { setRole(r); setNew(false); setError(""); };
  async function submit(e) {
    e.preventDefault(); setError("");
    const bad = isNew && Object.keys(RULES).find(k => !RULES[k].test.test(f[k]));
    if (bad) return setError(RULES[bad].hint);
    setBusy(true);
    try {
      if (isNew) await call("/register", null, f);
      const session = await call("/login", null, { email: f.email, password: f.password });
      if (session.role !== role) throw new Error(`This is ${session.role === "resident" ? "a resident" : "an organisation"} account. Choose that option above.`);
      onLogin(session);
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <div className="auth">
      <aside>
        <b className="brand">ConsentVault</b>
        <h1>{INTRO[role].lead}</h1>
        <div className="preview" aria-hidden="true">
          <p><b>Demo Bank</b><span>Approved</span></p>
          <p>Name and masked ID</p>
          <p className="bar"><i /></p>
          <p>You can revoke at any time</p>
        </div>
        <small>Student prototype with made-up data. Not a government service.</small>
      </aside>
      <form onSubmit={submit}>
        <h2>{isNew ? "Create your account" : "Welcome back"}</h2>
        <div className="tabs">
          {["resident", "organisation"].map(r => (
            <button type="button" key={r} aria-pressed={role === r} onClick={() => pick(r)}>{r === "resident" ? "Resident" : "Organisation"}</button>
          ))}
        </div>
        {isNew && field("name", "Full name")}
        {field("email", "Email", "email")}
        {field("password", "Password", show ? "text" : "password")}
        <label className="check"><input type="checkbox" checked={show} onChange={() => setShow(!show)} />Show password</label>
        {isNew && field("id_last4", "Last 4 digits of a made-up ID (filled in for you)")}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="wide" disabled={busy}>{busy ? "Please wait" : isNew ? "Create account" : "Log in"}</button>
        {role === "resident"
          ? <button type="button" className="link" onClick={() => { setNew(!isNew); setError(""); }}>{isNew ? "I already have an account" : "Create a resident account"}</button>
          : <p><small>Organisation accounts are approved in advance.</small></p>}
      </form>
    </div>
  );
}

function Effect({ fx }) {
  return (
    <div className={"fx " + fx.tone} role="status">
      <div>
        <svg viewBox="0 0 80 80" aria-hidden="true">
          <circle cx="40" cy="40" r="34" />
          {fx.done && <path d={fx.tone === "stop" ? "M28 28L52 52M52 28L28 52" : "M24 42l11 11 22-24"} />}
        </svg>
        <h3>{fx.done ? fx.text : "Securing your choice…"}</h3>
      </div>
    </div>
  );
}

const KINDS = { pdf: "PDF", jpeg: "JPEG image", word: "Word file" };
const ACCEPT = ".pdf,.jpg,.jpeg,.doc,.docx";
const BANK = ["Passbook", "Aadhaar sample", "PAN card sample"];
const COLLEGE = ["College ID", "Fee receipt", "Hall ticket"];
const LETTERS = "[\\p{L}\\p{M} ]+";

function LabelPick({ options, value, onChange }) {
  const [other, setOther] = useState(false);
  return (
    <>
      <select aria-label="Document name" value={other ? "Other" : value} onChange={e => { const o = e.target.value === "Other"; setOther(o); onChange(o ? "" : e.target.value); }}>
        {[...options, "Other"].map(x => <option key={x}>{x}</option>)}
      </select>
      {other && <input aria-label="Other document name" required pattern={LETTERS} title="Letters and spaces only" placeholder="Name of document" value={value} onChange={e => onChange(e.target.value)} />}
    </>
  );
}

function Documents({ token, act, fail }) {
  const [docs, setDocs] = useState([]);
  const [label, setLabel] = useState("College ID");
  const [file, setFile] = useState(null);
  const load = useCallback(() => call("/documents", token).then(setDocs).catch(fail), [token, fail]);
  useEffect(() => { load(); }, [load]);
  const [shown, setShown] = useState(null);
  async function preview(d) {
    const res = await fetch(`/api/documents/${d.id}/file`, { headers: { Authorization: "Bearer " + token } });
    if (!res.ok) return fail(new Error("Could not open the file"));
    const type = d.kind === "pdf" ? "application/pdf" : "image/jpeg";
    setShown({ ...d, url: URL.createObjectURL(new Blob([await res.arrayBuffer()], { type })) });
  }
  async function upload(e) {
    e.preventDefault();
    const form = e.target;
    if (file.size > 5000000) return fail(new Error("Choose a file smaller than 5 MB."));
    const content = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.onerror = no; r.readAsDataURL(file); });
    if (await act("Document saved", "go", () => call("/documents", token, { label, filename: file.name, content }))) { form.reset(); setFile(null); load(); }
  }
  return (
    <>
      <form className="box" onSubmit={upload}>
        <h3>Upload a document</h3>
        <p><small>Use made-up sample files only. Never upload a real Aadhaar, PAN or passbook. PDF, JPEG or Word, up to 5 MB.</small></p>
        <LabelPick options={[...COLLEGE, ...BANK]} value={label} onChange={setLabel} />
        <input type="file" required accept={ACCEPT} onChange={e => setFile(e.target.files[0])} />
        <button className="wide">Upload</button>
      </form>
      {shown && <div className="fx"><div className="viewer"><b>{shown.filename}</b>
        {shown.kind === "pdf" ? <iframe title={shown.filename} src={shown.url} /> : <img alt={shown.filename} src={shown.url} />}
        <button onClick={() => { URL.revokeObjectURL(shown.url); setShown(null); }}>Close</button></div></div>}
      {!docs.length && <p>No documents yet.</p>}
      {docs.map(d => (
        <article className="box" key={d.id}>
          <b>{d.label}</b><p>{d.filename} ({KINDS[d.kind]})</p>
          <button className="plain" onClick={() => d.kind === "word" ? save(`/documents/${d.id}/file`, token, d.filename).catch(fail) : preview(d)}>{d.kind === "word" ? "Download" : "View"}</button>{" "}
          <button className="danger" onClick={() => window.confirm(`Delete ${d.filename}?`) && act("Document deleted", "stop", () => call("/documents/" + d.id, token, null, "DELETE")).then(load)}>Delete</button>
        </article>
      ))}
    </>
  );
}

function Ticket({ code }) {
  const [left, setLeft] = useState(600);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const end = Date.now() + 600000;
    const t = setInterval(() => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000))), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="ticket">
      <strong>{code.code}</strong>
      <p>For {code.for} only. {left ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Expired. Create a new code."}</p>
      <button className="plain" onClick={() => navigator.clipboard.writeText(code.code).then(() => setCopied(true))}>{copied ? "Copied" : "Copy code"}</button>
    </div>
  );
}

// Merge back-to-back repeats so the history stays readable
const group = logs => logs.reduce((out, l) => {
  const last = out[out.length - 1];
  if (last && last.organisation === l.organisation && last.allowed === l.allowed
      && new Date(last.first) - new Date(l.time_utc) < 60000) { last.count++; last.first = l.time_utc; }
  else out.push({ ...l, first: l.time_utc, count: 1 });
  return out;
}, []);

async function save(path, token, name) {
  const res = await fetch("/api" + path, { headers: { Authorization: "Bearer " + token } });
  if (!res.ok) throw new Error("No active consent for this file");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob());
  a.download = name; a.click();
}

const TABS = {
  Requests: c => c.status === "pending",
  Approved: c => ["approved", "expired", "revoked"].includes(c.status) && !c.incomplete,
  Declined: c => c.status === "rejected",
  Incomplete: c => c.incomplete
};
const HOURS = [[1, "1 hour"], [24, "1 day"], [168, "7 days"], [720, "30 days"]];

function Home({ token, role, logout }) {
  const resident = role === "resident";
  const [page, setPage] = useState("Overview");
  const [me, setMe] = useState(null);
  const [list, setList] = useState([]);
  const [links, setLinks] = useState([]);
  const [logs, setLogs] = useState([]);
  const [mine, setMine] = useState([]);
  const [orgs, setOrgs] = useState([]);
  const [org, setOrg] = useState("");
  const [code, setCode] = useState(null);
  const [open, setOpen] = useState(null);
  const [tab, setTab] = useState("Requests");
  const [ticked, setTicked] = useState([]);
  const [hours, setHours] = useState(24);
  const [picked, setPicked] = useState({});
  const [notes, setNotes] = useState({});
  const [join, setJoin] = useState("");
  const [req, setReq] = useState({ link_id: "", purpose: "", fields: ["name"] });
  const [asks, setAsks] = useState([]);
  const [ask, setAsk] = useState({ pick: "", other: "", kind: "pdf", max_mb: 2 });
  const [error, setError] = useState("");
  const [fx, setFx] = useState(null);
  const [shown, setShown] = useState(null);

  const fail = useCallback(e => (e.status === 401 ? logout() : setError(e.message)), [logout]);
  const load = useCallback(async () => {
    try {
      setList(await call("/consents", token));
      setLinks(await call("/connections", token));
      if (resident) { setLogs(await call("/logs", token)); setMine(await call("/documents", token)); }
    } catch (e) { fail(e); }
  }, [token, resident, fail]);
  useEffect(() => {
    call("/me", token).then(setMe).catch(fail);
    if (resident) call("/organisations", token).then(o => { setOrgs(o); setOrg(o[0]?.org_id); }).catch(fail);
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [token, resident, load, fail]);

  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function act(text, tone, action) {
    setError(""); setFx({ tone, text });
    try {
      await Promise.all([action(), wait(700)]);
      setFx({ tone, text, done: true });
      await load(); await wait(1100);
      setFx(null); return true;
    } catch (e) { fail(e); }
    setFx(null); return false;
  }
  const post = (path, body) => call(path, token, body, "POST");

  const presets = me?.name?.includes("College") ? COLLEGE : me?.name?.includes("Employer") ? ["Marks card", "Offer letter", "ID proof"]
    : me?.name?.includes("Scholarship") ? ["Income certificate", "Marks card", "Passbook"] : BANK;

  function approve(c, label) {
    const chosen = c.documents.filter(d => picked[d.id]);
    const names = chosen.map(d => mine.find(m => m.id === Number(picked[d.id]))?.filename);
    const what = [...c.fields.map(f => LABELS[f]), ...names].join(", ");
    const missing = c.documents.length - chosen.length;
    if (!window.confirm(`You are sharing ${what} with ${c.organisation}.` + (missing ? ` ${missing} requested document(s) are missing, so this will be marked Incomplete.` : "") + " Proceed?")) return;
    act(label, "go", () => post(`/consents/${c.consent_id}/approve`, { hours, attachments: Object.fromEntries(chosen.map(d => [d.id, Number(picked[d.id])])) }));
  }
  async function attach(d, file) {
    if (file.size > d.max_mb * 1000000) return setError(`Choose a file under ${d.max_mb} MB.`);
    const content = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.readAsDataURL(file); });
    // The resident picked this file for this request, so select it for her
    act("Document saved", "go", async () => { const doc = await post("/documents", { label: d.label, filename: file.name, content }); setPicked(p => ({ ...p, [d.id]: String(doc.id) })); });
  }
  async function view(c, d) {
    setError("");
    const res = await fetch(`/api/consents/${c.consent_id}/files/${d.id}`, { headers: { Authorization: "Bearer " + token } });
    if (!res.ok) return fail(new Error("No active consent for this file"));
    const type = d.kind === "pdf" ? "application/pdf" : "image/jpeg";
    setShown({ kind: d.kind, filename: d.file, url: URL.createObjectURL(new Blob([await res.arrayBuffer()], { type })) });
  }
  function shareMore(c) {
    const chosen = c.documents.filter(d => !d.shared && picked[d.id]);
    if (!chosen.length) return setError("Choose a file first.");
    const names = chosen.map(d => mine.find(m => m.id === Number(picked[d.id]))?.filename).join(", ");
    if (window.confirm(`You are sharing ${names} with ${c.organisation}. Proceed?`))
      act("Files shared", "go", () => post(`/consents/${c.consent_id}/files`, { attachments: Object.fromEntries(chosen.map(d => [d.id, Number(picked[d.id])])) }));
  }
  const duration = <select aria-label="Access duration" value={hours} onChange={e => setHours(Number(e.target.value))}>{HOURS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>;
  const ext = { pdf: ".pdf", jpeg: ".jpg,.jpeg", word: ".doc,.docx" };

  const card = c => (
    <article className={"permit " + c.status} key={c.consent_id}>
      <header><strong>{resident ? c.organisation : `${c.resident}, request ${c.consent_id}`}</strong>
        <span className="status">{c.again ? "Re-requested, " : ""}{c.incomplete ? "incomplete, " : ""}{c.status}</span></header>
      <p>{c.purpose}. Asks for: {c.fields.map(f => LABELS[f]).join(", ")}.</p>
      {c.note && <p><b>Note:</b> {c.note}</p>}
      {c.documents.map(d => (
        <div className="row" key={d.id}>
          <span><b>{d.label}</b> ({KINDS[d.kind]}, up to {d.max_mb} MB){d.file ? ": " + d.file : ""}</span>
          {resident && (c.status !== "approved" || !d.shared) && <>
            <select aria-label={"File for " + d.label} value={picked[d.id] || ""} onChange={e => setPicked({ ...picked, [d.id]: e.target.value })}>
              <option value="">Choose a file</option>
              {mine.filter(m => m.kind === d.kind).map(m => <option key={m.id} value={m.id}>{m.filename}</option>)}
            </select>
            <label>Upload new<input type="file" accept={ext[d.kind]} onChange={e => { if (e.target.files[0]) attach(d, e.target.files[0]); e.target.value = ""; }} /></label>
          </>}
          {!resident && c.status === "approved" && d.shared && d.kind !== "word" && <button onClick={() => view(c, d)}>View file</button>}
          {!resident && c.status === "approved" && d.shared && <button className="plain" onClick={() => save(`/consents/${c.consent_id}/files/${d.id}`, token, d.file).catch(fail)}>Download</button>}
        </div>
      ))}
      <div className="row">
        {resident && c.status === "pending" && <>{duration}<button onClick={() => approve(c, "Access approved")}>Approve</button>
          <button className="plain" onClick={() => act("Request rejected", "stop", () => post(`/consents/${c.consent_id}/reject`))}>Reject</button></>}
        {resident && c.status === "approved" && c.documents.some(d => !d.shared) && <button onClick={() => shareMore(c)}>Share selected files</button>}
        {resident && c.status === "approved" && <button className="danger" onClick={() => window.confirm(`Stop ${c.organisation} from seeing this?`) && act("Access revoked", "stop", () => post(`/consents/${c.consent_id}/revoke`))}>Revoke access</button>}
        {resident && ["revoked", "rejected", "expired"].includes(c.status) && <>{duration}<button onClick={() => approve(c, "Access restored")}>Approve again</button></>}
        {!resident && c.status === "approved" && <button onClick={async () => { setError(""); try { const data = await call(`/consents/${c.consent_id}/data`, token); setNotes({ ...notes, ["v" + c.consent_id]: data }); } catch (e) { fail(e); } }}>View details</button>}
      </div>
      {!resident && c.status === "approved" && notes["v" + c.consent_id] && <dl>{Object.entries(notes["v" + c.consent_id]).map(([k, v]) => <div key={k}><dt>{LABELS[k]}</dt><dd>{v}</dd></div>)}</dl>}
      {!resident && c.can_rerequest && <div className="row">
        <input aria-label="Reason for re-request" placeholder="What was missing or wrong?" value={notes[c.consent_id] || ""} onChange={e => setNotes({ ...notes, [c.consent_id]: e.target.value })} />
        <button className="plain" onClick={() => act("Re-request sent", "go", () => post(`/consents/${c.consent_id}/rerequest`, { note: notes[c.consent_id] || "" }))}>Re-request once</button></div>}
    </article>
  );

  const tabbed = items => <>
    <div className="tabs">{Object.keys(TABS).map(t => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t} ({items.filter(TABS[t]).length})</button>)}</div>
    {!items.filter(TABS[tab]).length && <p>Nothing here.</p>}
    {items.filter(TABS[tab]).map(card)}
  </>;

  const link = links.find(l => l.link_id === open);
  const theirs = list.filter(c => c.link_id === open);
  const live = theirs.filter(c => c.status === "approved");
  const sel = links.find(l => l.link_id === Number(req.link_id));
  const pages = resident ? ["Overview", "Connect", "Organisations", "Documents", "Requests", "Activity"] : ["Overview", "New request", "Requests"];
  const count = f => list.filter(f).length;
  const stats = [["Active", count(c => c.status === "approved")], ["Pending", count(TABS.Requests)], ["Incomplete", count(TABS.Incomplete)], ["Connected", links.filter(l => l.active).length]];
  const days = [...Array(7)].map((_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    const on = logs.filter(l => new Date(l.time_utc + "Z").toDateString() === d.toDateString());
    return { label: d.toLocaleDateString(undefined, { weekday: "short" }), ok: on.filter(l => l.allowed).length, no: on.filter(l => !l.allowed).length };
  });
  const max = Math.max(1, ...days.map(d => d.ok + d.no));
  const name = l => resident ? l.name : l.resident + (links.filter(x => x.resident === l.resident).length > 1 ? ` (connection ${l.link_id})` : "");

  return (
    <div className="shell">
      {fx && <Effect fx={fx} />}
      {shown && <div className="fx"><div className="viewer"><b>{shown.filename}</b>
        {shown.kind === "pdf" ? <iframe title={shown.filename} src={shown.url} /> : <img alt={shown.filename} src={shown.url} />}
        <button onClick={() => { URL.revokeObjectURL(shown.url); setShown(null); }}>Close</button></div></div>}
      <aside className="side">
        <b className="brand">ConsentVault</b>
        {pages.map(p => <button key={p} aria-current={page === p ? "page" : undefined} onClick={() => { setPage(p); setOpen(null); setError(""); }}>{p === "Organisations" ? "Connected organisations" : p}</button>)}
        <button className="out" onClick={logout}>Log out</button>
      </aside>
      <main>
        <header><div><h1>{page === "Organisations" ? "Connected organisations" : page}</h1><p>{me?.name}{resident ? ", ID " + (me?.masked_id || "") : ", approved organisation (simulated)"}</p></div>
          <span className="avatar">{me?.name?.[0]?.toUpperCase()}</span></header>
        {error && <p className="error" role="alert">{error}</p>}
        {resident && links.filter(l => l.asking).map(l => <section className="box" key={l.link_id}><b>{l.name} wants to send more requests today.</b>
          <div className="row">{[1, 3, 7].map(n => <button key={n} onClick={() => act("Extra requests allowed", "go", () => post(`/connections/${l.link_id}/answer`, { extra: n }))}>Allow {n}</button>)}
            <button className="plain" onClick={() => act("Declined", "stop", () => post(`/connections/${l.link_id}/answer`, { extra: 0 }))}>Decline</button></div></section>)}

        {page === "Overview" && <>
          <div className="stats">{stats.map(([k, v]) => <div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
          {resident && list.filter(c => c.incomplete && !list.some(n => n.parent === c.consent_id && ["approved", "expired", "revoked"].includes(n.status) && !n.incomplete)).map(c => <p className="error" key={c.consent_id}>Incomplete approval: {c.organisation}, {c.purpose.replace(/\.+$/, "")}.</p>)}
          {resident && <section className="box"><h3>Views in the last 7 days</h3>
            <div className="chart">{days.map(d => <div key={d.label} title={`${d.ok} allowed, ${d.no} blocked`}>
              <div><i className="no" style={{ height: d.no / max * 100 + "%" }} /><i className="ok" style={{ height: d.ok / max * 100 + "%" }} /></div>{d.label}</div>)}</div>
            <p><span className="ok">Green: allowed</span> &nbsp; <span className="no">Red: blocked</span></p></section>}
          <button onClick={() => setPage(resident ? "Connect" : "New request")}>{resident ? "Connect an organisation" : "New request"}</button>
        </>}

        {page === "Connect" && <section className="box"><h3>Create a one-time code</h3><p><small>The organisation that uses your code will see your name.</small></p>
          <div className="row"><select aria-label="Organisation" value={org} onChange={e => { setOrg(Number(e.target.value)); setCode(null); }}>{orgs.map(o => <option key={o.org_id} value={o.org_id}>{o.name}</option>)}</select>
            <button onClick={async () => { try { setCode(await post("/codes", { org_id: org })); } catch (e) { fail(e); } }}>Create code</button></div>
          {code && <Ticket key={code.code} code={code} />}</section>}

        {page === "Organisations" && !link && <>
          {!links.length && <p>No organisations yet. Create a code on Connect.</p>}
          {links.map(l => <article className="box row" key={l.link_id}><b>{l.name}</b><span>{l.active ? "Connected" : "Stopped"}, {l.sent} of {l.limit} requests today</span>
            <button onClick={() => { setOpen(l.link_id); setTab("Requests"); setTicked([]); }}>Open</button></article>)}
        </>}
        {page === "Organisations" && link && <>
          <div className="row"><button className="plain" onClick={() => setOpen(null)}>Back</button><h3>{link.name}</h3>
            {link.active && <button className="danger" onClick={() => window.confirm(`Stop new requests from ${link.name}? You can then choose what happens to existing approvals.`) && act("Requests stopped", "stop", () => post(`/connections/${link.link_id}/stop`))}>Stop requests</button>}</div>
          {live.length > 0 && <section className="box"><h3>Current access</h3>
            <label className="check"><input type="checkbox" checked={live.every(c => ticked.includes(c.consent_id))} onChange={e => setTicked(e.target.checked ? live.map(c => c.consent_id) : [])} />Select all</label>
            {live.map(c => <label className="check" key={c.consent_id}><input type="checkbox" checked={ticked.includes(c.consent_id)} onChange={() => setTicked(ticked.includes(c.consent_id) ? ticked.filter(i => i !== c.consent_id) : [...ticked, c.consent_id])} />{c.purpose}</label>)}
            <p><small>Unticked approvals are kept as they are.</small></p>
            <div className="row">{duration}<button disabled={!ticked.length} onClick={() => act("Expiry updated", "go", () => post("/consents/bulk", { ids: ticked, hours }))}>Change expiry</button>
              <button className="danger" disabled={!ticked.length} onClick={() => window.confirm("Revoke the selected approvals?") && act("Access revoked", "stop", () => post("/consents/bulk", { ids: ticked }))}>Revoke selected</button></div></section>}
          {tabbed(theirs)}
          <section className="box"><h3>Activity</h3><ul>{logs.filter(l => theirs.some(c => c.consent_id === l.consent_id)).slice(0, 15).map((l, i) => <li key={i}><span>{new Date(l.time_utc + "Z").toLocaleString()}</span><b className={l.allowed ? "ok" : "no"}>{l.allowed ? "Allowed" : "Blocked"}</b></li>)}</ul></section>
        </>}

        {page === "Documents" && <Documents token={token} act={act} fail={fail} />}
        {page === "Requests" && (resident ? <>{!count(TABS.Requests) && <p>No requests waiting.</p>}{list.filter(TABS.Requests).map(card)}</> : tabbed(list))}
        {page === "Activity" && <section className="box"><ul>{group(logs).map((l, i) => <li key={i}><span>{l.organisation}, {new Date(l.time_utc + "Z").toLocaleString()}{l.count > 1 && `, ${l.count} attempts`}</span><b className={l.allowed ? "ok" : "no"}>{l.allowed ? "Allowed" : "Blocked"}</b></li>)}</ul></section>}

        {page === "New request" && <>
          <section className="box"><h3>Connect a new resident</h3><div className="row"><input aria-label="Code" placeholder="One-time code" value={join} onChange={e => setJoin(e.target.value)} />
            <button disabled={!join} onClick={() => act("Connected", "go", async () => { await post("/connect", { code: join }); setJoin(""); })}>Connect</button></div></section>
          <form className="box" onSubmit={e => { e.preventDefault(); act("Request sent", "go", async () => { await post("/requests", { ...req, link_id: Number(req.link_id), documents: asks }); setAsks([]); setReq({ ...req, purpose: "" }); }); }}>
            <h3>Send a request</h3>
            <label>Resident<select required value={req.link_id} onChange={e => setReq({ ...req, link_id: e.target.value })}><option value="">Choose a connection</option>{links.filter(l => l.active).map(l => <option key={l.link_id} value={l.link_id}>{name(l)}</option>)}</select></label>
            {sel && <p>{sel.sent} of {sel.limit} requests used today. {sel.sent >= sel.limit && <button type="button" className="plain" disabled={sel.asked} onClick={() => act("Asked the resident", "go", () => post(`/connections/${sel.link_id}/ask`))}>{sel.asked ? "Already asked today" : "Ask for more"}</button>}</p>}
            <label>Why do you need it?<input required value={req.purpose} onChange={e => setReq({ ...req, purpose: e.target.value })} placeholder="Admission 2027 - fee verification" /></label>
            <div className="row">{Object.keys(LABELS).map(k => <label key={k} className="check"><input type="checkbox" checked={req.fields.includes(k)} onChange={() => setReq({ ...req, fields: req.fields.includes(k) ? req.fields.filter(x => x !== k) : [...req.fields, k] })} />{LABELS[k]}</label>)}</div>
            <h3>Documents needed (optional)</h3>
            <div className="row">
              <select aria-label="Document" value={ask.pick || presets[0]} onChange={e => setAsk({ ...ask, pick: e.target.value })}>{[...presets, "Other"].map(x => <option key={x}>{x}</option>)}</select>
              {ask.pick === "Other" && <label>Document name<input value={ask.other} onChange={e => setAsk({ ...ask, other: e.target.value })} /></label>}
              <select aria-label="File type" value={ask.kind} onChange={e => setAsk({ ...ask, kind: e.target.value })}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
              <label>Max MB<input type="number" min="1" max="5" value={ask.max_mb} onChange={e => setAsk({ ...ask, max_mb: Number(e.target.value) })} /></label>
              <button type="button" className="plain" disabled={asks.length >= 8} onClick={() => {
                const label = (ask.pick === "Other" ? ask.other : ask.pick || presets[0]).trim();
                if (!/^[\p{L}\p{M} ]+$/u.test(label)) return setError("Type a document name using letters and spaces.");
                setError(""); setAsks([...asks, { label, kind: ask.kind, max_mb: ask.max_mb }]); setAsk({ ...ask, other: "" }); }}>Add</button>
            </div>
            <ul>{asks.map((a, i) => <li key={i}>{a.label}, {KINDS[a.kind]}, {a.max_mb} MB<button type="button" className="plain" onClick={() => setAsks(asks.filter((_, j) => j !== i))}>Remove</button></li>)}</ul>
            <button disabled={!req.fields.length}>Send request</button>
          </form></>}
      </main>
    </div>
  );
}

function App() {
  const [session, setSession] = useState(null);
  const logout = useCallback(() => setSession(null), []);
  return session ? <Home {...session} logout={logout} /> : <Login onLogin={setSession} />;
}

createRoot(document.getElementById("root")).render(<App />);
