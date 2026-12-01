import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const pageGroups = [
  { title: 'Início', items: [['dashboard', 'Visão geral']] },
  { title: 'Relacionamento', items: [['clients', 'Clientes e perfis'], ['employees', 'Funcionários']] },
  { title: 'Planejamento', items: [['campaigns', 'Campanhas'], ['channels', 'Canais'], ['pieces', 'Peças de divulgação'], ['publications', 'Publicações']] },
  { title: 'Atendimento', items: [['receives', 'Recebimentos'], ['interactions', 'Interações WhatsApp'], ['whatsapp-individual', 'WhatsApp Individual']] },
  { title: 'Referência', items: [['database', 'Banco de dados']] },
];
const pages = pageGroups.flatMap(({ items }) => items);
const titles = {
  clients: 'cliente', employees: 'funcionário', campaigns: 'campanha', channels: 'canal',
  pieces: 'peça', publications: 'publicação', interactions: 'interação', receives: 'visualização manual',
  database: 'tabela', 'whatsapp-individual': 'mensagem WhatsApp',
};
const date = value => {
  if (!value) return '—';
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? '—' : time.toLocaleString('pt-BR');
};
const money = value => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const formatBytes = value => `${(Number(value) / 1024).toFixed(1)} kB`;
const uniqueTags = values => {
  const seen = new Set();
  return values
    .map(value => String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' '))
    .filter(value => {
      const key = value.toLocaleLowerCase('pt-BR');
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};
const localTime = value => {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return '';
  return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 23);
};
const toIso = (value, name) => {
  const time = new Date(value);
  if (!value || Number.isNaN(time.getTime())) throw new Error(`Informe ${name} válido.`);
  return time.toISOString();
};
const badge = value => <span className={`badge ${['Ativo', 'Simulada', 'Enviado', 'Interessado', 'Concedido'].includes(value) ? 'interested' : ['Cancelada', 'Inativo', 'Revogado'].includes(value) ? 'not_interested' : 'scheduled'}`}>{value === 'Enviado' ? 'Enviado (simulado)' : value}</span>;
const keyOf = (type, row) => ({
  clients: row.CNPJ, employees: row.ID_FUNCIONARIO, campaigns: row.ID_CAMPANHA,
  channels: row.ID_CANAL, pieces: `${row.ID_CAMPANHA}/${row.numero_peca}`,
  publications: row.ID_PUBLICACAO, interactions: row.ID_INTERACAO, receives: `${row.ID_CAMPANHA}/${row.CNPJ_CLIENTE}`,
  audit: row.ID_AUDITORIA, 'whatsapp-individual': row.deliveryId || row.id,
}[type]);
const downloadJson = (name, payload) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const nowFields = () => {
  const now = new Date().toISOString();
  return { data_publicacao: now.slice(0, 10), horario: now.slice(11, 19) };
};
const initial = type => ({
  clients: { CNPJ: '', razao_social: '', nome_fantasia: '', email: '', rua: '', numero: '', bairro: '', cidade: '', pais: 'Brasil', cep: '', total_gasto: '0', telefones: [], interesses_texto: '', preferencias_texto: '' },
  employees: { nome: '', especializacao: 'RESPONSAVEL_DIVULGACAO', ID_SUPERVISOR: '' },
  campaigns: { titulo_oferta: '', texto_mensagem: '', ID_RESPONSAVEL: '', envio_mensagens: 'Rascunho', status: 'Ativo', data_agendamento: '', clientes: [], canais: [] },
  channels: { nome: '', tipo: '' },
  pieces: { ID_CAMPANHA: '', numero_peca: 1, tipo: '', nome_arquivo: '', formato: 'PNG' },
  publications: { ID_CAMPANHA: '', ID_CANAL: '', ...nowFields(), conteudo: '' },
  interactions: { ID_CAMPANHA: '', CNPJ_CLIENTE: '', ID_ATENDENTE: '', data_hora: localTime(new Date()), tipo_interacao: 'Resposta demonstrativa', status: 'Em atendimento' },
  receives: { data_visualizacao: '' },
  'whatsapp-individual': { contactId: '', phone: '', name: '', message: '', delay: '', linkPreview: false },
}[type]);
async function api(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method, headers: body ? { 'Content-Type': 'application/json' } : {},
      credentials: 'include',
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.');
  }
  const raw = await response.text();
  let data = {};
  if (raw) {
    try { data = JSON.parse(raw); }
    catch { if (response.ok) throw new Error('O servidor retornou uma resposta inválida.'); }
  }
  if (!response.ok) throw Object.assign(new Error(data.error || `Falha na solicitação (${response.status}).`), { status: response.status });
  return data;
}
const digitsOnly = value => String(value || '').replace(/\D/g, '');
function Input({ label, value, onChange, type = 'text', ...props }) {
  return <label>{label}<input type={type} value={value ?? ''} onChange={event => onChange(event.target.value)} {...props} /></label>;
}

const focusableSelector = [
  'a[href]', 'button:not([disabled])', 'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function LiveRegions({ message }) {
  const polite = message && !message.assertive ? message.text : '';
  const assertive = message && message.assertive ? message.text : '';
  return <>
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{polite}</div>
    <div className="sr-only" role="alert" aria-live="assertive" aria-atomic="true">{assertive}</div>
  </>;
}

function Dialog({ role = 'dialog', labelledBy, describedBy, wide = false, busy = false, onClose, children }) {
  const panel = useRef(null);
  const close = useRef(onClose);
  const isBusy = useRef(busy);
  close.current = onClose;
  isBusy.current = busy;
  useEffect(() => {
    const node = panel.current;
    const previous = document.activeElement;
    const items = () => Array.from(node.querySelectorAll(focusableSelector))
      .filter(item => item.getClientRects().length > 0 && item.getAttribute('aria-hidden') !== 'true');
    node.focus();
    const keydown = event => {
      if (event.key === 'Escape') {
        if (!isBusy.current) { event.preventDefault(); close.current(); }
        return;
      }
      if (event.key !== 'Tab') return;
      const list = items();
      if (!list.length) { event.preventDefault(); node.focus(); return; }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      const boundary = active === node || !node.contains(active);
      if (event.shiftKey && (active === first || boundary)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (active === last || boundary)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = previousOverflow;
      if (previous && previous.isConnected && typeof previous.focus === 'function') previous.focus();
      else document.getElementById('conteudo-principal')?.focus();
    };
  }, []);
  return <div className="modal-backdrop" onClick={event => { if (event.target === event.currentTarget && !isBusy.current) close.current(); }}>
    <section ref={panel} tabIndex={-1} className={`modal${wide ? ' wide-modal' : ''}`} role={role} aria-modal="true" aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {children}
    </section>
  </div>;
}

function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [page, setPage] = useState('dashboard');
  const [data, setData] = useState({ clients: [], campaignClients: [], employees: [], campaigns: [], channels: [], pieces: [], publications: [], receives: [], interactions: [], database: [], dashboard: null, whatsappMessages: [], whatsappContacts: [] });
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [modal, setModal] = useState(null);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ interesse: '', preferencia: '', gasto_min: '', gasto_max: '' });
  const [filteredClients, setFilteredClients] = useState(null);
  const [appliedFilters, setAppliedFilters] = useState(null);
  const [audienceFilter, setAudienceFilter] = useState({ interesse: '', preferencia: '', gasto_min: '', gasto_max: '' });
  const [login, setLogin] = useState({ username: '', password: '' });
  const [confirmation, setConfirmation] = useState(null);
  const [announcement, setAnnouncement] = useState(null);
  const uiBusy = useRef(false);
  uiBusy.current = busy || Boolean(modal) || Boolean(confirmation);
  const report = error => {
    setNotice({ error: true, text: error.message });
    if (error.status === 401) { setUser(null); setModal(null); setConfirmation(null); }
  };
  async function reload() {
    setLoading(true);
    try {
      const requests = [
        ['clients', 'clients'], ['campaignClients', 'campaign-clients'], ['employees', 'employees'],
        ['campaigns', 'campaigns'], ['channels', 'channels'], ['pieces', 'pieces'],
        ['publications', 'publications'], ['receives', 'receives'], ['interactions', 'interactions'],
        ['database', 'database'], ['dashboard', 'dashboard'], ['whatsappMessages', 'whatsapp/messages'],
        ['whatsappContacts', 'whatsapp/contacts'],
      ];
      const results = await Promise.all(requests.map(([, path]) => api(path)));
      setData(Object.fromEntries(requests.map(([key], i) => [
        key,
        key === 'whatsappContacts'
          ? (Array.isArray(results[i]) ? results[i] : (Array.isArray(results[i]?.contacts) ? results[i].contacts : []))
          : results[i],
      ])));
      if (page === 'clients' && appliedFilters !== null) setFilteredClients(await api(`clients?${new URLSearchParams(appliedFilters)}`));
    } finally { setLoading(false); }
  }
  useEffect(() => {
    api('me').then(setUser).catch(error => { if (error.status !== 401) report(error); }).finally(() => setBooting(false));
  }, []);
  useEffect(() => {
    const title = user ? pages.find(([key]) => key === page)[1] : null;
    document.title = title ? `${title} | RSouza Central de campanhas` : 'RSouza | Central de campanhas';
  }, [page, user]);
  useEffect(() => {
    if (!notice?.text) return undefined;
    setAnnouncement(null);
    const timer = window.setTimeout(() => setAnnouncement({ text: notice.text, assertive: Boolean(notice.error) }), 60);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!user) return;
    reload().catch(report);
    const timer = setInterval(() => { if (!document.hidden && !uiBusy.current) reload().catch(report); }, 30_000);
    return () => clearInterval(timer);
  }, [user, page, appliedFilters]);
  async function act(work, message) {
    setBusy(true);
    setNotice(null);
    try { await work(); await reload(); setNotice({ text: message }); }
    catch (error) { report(error); }
    finally { setBusy(false); }
  }
  async function authenticate(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try { await api('login', 'POST', login); setUser(await api('me')); setLogin({ username: '', password: '' }); }
    catch (error) { report(error); }
    finally { setBusy(false); }
  }
  function open(type, row, defaults = {}) {
    const values = { ...initial(type), ...row, ...defaults };
    if (type === 'clients' && row) {
      values.telefones = row.telefones.map(phone => ({ ...phone }));
      values.interesses_texto = row.interesses.join(', ');
      values.preferencias_texto = row.preferencias.join(', ');
    }
    if (type === 'campaigns' && row?.data_agendamento) values.data_agendamento = localTime(row.data_agendamento);
    if (type === 'interactions' && row) values.data_hora = localTime(row.data_hora);
    if (type === 'receives') values.data_visualizacao = row.data_visualizacao ? localTime(row.data_visualizacao) : '';
    setModal({ type, id: row ? keyOf(type, row) : null, values });
    setAudienceFilter({ interesse: '', preferencia: '', gasto_min: '', gasto_max: '' });
    setNotice(null);
  }
  const field = (key, value) => setModal(current => ({ ...current, values: { ...current.values, [key]: value } }));
  const toggle = (key, value, checked) => field(key, checked ? [...modal.values[key], value] : modal.values[key].filter(item => item !== value));
  const appendTag = (key, value) => {
    const tags = uniqueTags((modal.values[key] || '').split(','));
    if (tags.some(tag => tag.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR'))) return;
    field(key, [...tags, value].join(', '));
  };
  async function save(event) {
    event.preventDefault();
    const { type, id, values } = modal;
    await act(async () => {
      const body = { ...values };
      if (type === 'clients') {
        const tags = value => uniqueTags(value.split(','));
        body.interesses = tags(values.interesses_texto);
        body.preferencias = tags(values.preferencias_texto);
      }
      if (type === 'campaigns' && body.envio_mensagens === 'Agendada') body.data_agendamento = toIso(body.data_agendamento, 'a data e hora do agendamento');
      if (type === 'interactions') body.data_hora = toIso(body.data_hora, 'a data e hora da interação');
      if (type === 'receives') body.data_visualizacao = body.data_visualizacao ? toIso(body.data_visualizacao, 'a data e hora da visualização') : null;
      
      if (type === 'whatsapp-individual') {
        // Envia mensagem via Evolution API
        const { contactId, phone, name, message, delay, linkPreview } = values;
        const normalizedPhone = String(phone || '').replace(/\D/g, '');
        const trimmedMessage = String(message || '').trim();
        if (!normalizedPhone || !trimmedMessage) throw new Error('Informe o telefone e a mensagem antes de enviar.');
        if (normalizedPhone.length < 10 || normalizedPhone.length > 15) throw new Error('Informe o telefone completo com código do país e DDD, usando entre 10 e 15 dígitos.');
        const result = await api('whatsapp/send/text', 'POST', { number: normalizedPhone, text: trimmedMessage, delay: delay ? Number(delay) : undefined, linkPreview: Boolean(linkPreview) });
        setNotice({ text: `Mensagem enviada com sucesso! ID: ${result.messageId}` });
        setModal(null);
        return;
      }
      
      await api(`${type}${id !== null ? `/${id}` : ''}`, id !== null ? 'PUT' : 'POST', body);
      setModal(null);
    }, 'Registro salvo com sucesso.');
  }
  const confirm = (title, detail, work, message) => setConfirmation({ title, detail, work, message });
  const remove = (type, row) => confirm('Excluir registro?', 'Os vínculos obrigatórios e o histórico podem impedir a exclusão.',
    () => api(`${type}/${keyOf(type, row)}`, 'DELETE'), 'Registro excluído.');
  const changePage = next => {
    setPage(next); setSearch(''); setNotice(null); setFilteredClients(null); setAppliedFilters(null);
    setFilters({ interesse: '', preferencia: '', gasto_min: '', gasto_max: '' });
  };
  const controls = (type, row) => <div className="actions wrap">
    <button className="secondary small" onClick={() => open(type, row)} disabled={busy}>Editar</button>
    <button className="text-button danger" onClick={() => remove(type, row)} disabled={busy}>Excluir</button>
  </div>;
  const rows = (page === 'dashboard' ? [] : page === 'clients' && filteredClients !== null ? filteredClients : data[page] || [])
    .filter(row => JSON.stringify(row).toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  const pageTitle = pages.find(([key]) => key === page)[1];
  const responsible = data.employees.filter(employee => employee.especializacao === 'RESPONSAVEL_DIVULGACAO');
  const attendants = data.employees.filter(employee => employee.especializacao === 'ATENDENTE_WHATSAPP');
  const pendingCampaigns = data.campaigns.filter(campaign => ['Rascunho', 'Agendada'].includes(campaign.envio_mensagens));
  const sent = data.receives.filter(row => row.status_envio === 'Enviado');
  const interests = uniqueTags(data.clients.flatMap(client => client.interesses)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const preferences = uniqueTags(data.clients.flatMap(client => client.preferencias)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const campaignInterests = uniqueTags(data.campaignClients.flatMap(client => client.interesses)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const campaignPreferences = uniqueTags(data.campaignClients.flatMap(client => client.preferencias)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const contacts = (() => {
    const byPhone = new Map();
    for (const contact of (Array.isArray(data.whatsappContacts) ? data.whatsappContacts : [])) {
      const phone = digitsOnly(contact.phone);
      if (!phone) continue;
      byPhone.set(phone, {
        id: contact.id || `whatsapp-${phone}`,
        phone,
        name: contact.name || 'Contato WhatsApp',
      });
    }
    for (const client of data.clients) {
      for (const phoneRow of (Array.isArray(client.telefones) ? client.telefones : [])) {
        const phone = digitsOnly(phoneRow.numero);
        if (!phone) continue;
        if (!byPhone.has(phone)) {
          byPhone.set(phone, {
            id: `client-${client.CNPJ}-${phone}`,
            phone,
            name: client.nome_fantasia || client.razao_social || 'Empresa',
          });
        }
      }
    }
    return Array.from(byPhone.values()).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  })();
  const filterFields = (values, update, tags = { interests, preferences }) => <div className="filter-fields">
    <label>Interesse<select value={values.interesse} onChange={event => update({ ...values, interesse: event.target.value })}><option value="">Qualquer interesse</option>{tags.interests.map(value => <option key={value}>{value}</option>)}</select></label>
    <label>Preferência<select value={values.preferencia} onChange={event => update({ ...values, preferencia: event.target.value })}><option value="">Qualquer preferência</option>{tags.preferences.map(value => <option key={value}>{value}</option>)}</select></label>
    <Input label="Gasto mínimo (R$)" type="number" min="0" step="0.01" value={values.gasto_min} onChange={value => update({ ...values, gasto_min: value })} />
    <Input label="Gasto máximo (R$)" type="number" min="0" step="0.01" value={values.gasto_max} onChange={value => update({ ...values, gasto_max: value })} />
  </div>;
  if (booting) return <>
    <a className="skip-link" href="#conteudo-principal">Pular para o conteúdo</a>
    <LiveRegions message={announcement} />
    <main id="conteudo-principal" tabIndex={-1} className="boot">Carregando central de campanhas...</main>
  </>;
  if (!user) return <>
    <a className="skip-link" href="#conteudo-principal">Pular para o conteúdo</a>
    <LiveRegions message={announcement} />
    <main id="conteudo-principal" tabIndex={-1} className="login-layout">
    <section className="login-story">
      <div className="brand"><span className="brand-mark">R</span><span>RSOUZA<small>CENTRAL DE CAMPANHAS</small></span></div>
      <h1>A peça certa.<br />A mensagem certa.<br /><em>O cliente certo.</em></h1>
      <p>Organize clientes e campanhas para garagens de ônibus.</p>
    </section>
    <section className="login-panel"><form onSubmit={authenticate} className="login-card">
      <h2>Bem-vindo de volta</h2><p>Acesse sua conta para continuar.</p>
      {notice && <div className="notice error">{notice.text}</div>}
      <Input label="Usuário" autoComplete="username" required value={login.username} onChange={value => setLogin({ ...login, username: value })} />
      <Input label="Senha" type="password" autoComplete="current-password" required maxLength={200} value={login.password} onChange={value => setLogin({ ...login, password: value })} />
      <button className="primary" disabled={busy}>{busy ? 'Entrando...' : 'Entrar no sistema →'}</button>
      <div className="demo-note"><strong>Ambiente demonstrativo</strong><br />Sem envios reais. Os dados de exemplo são fictícios.</div>
    </form></section>
    </main>
  </>;
  return <>
    <a className="skip-link" href="#conteudo-principal">Pular para o conteúdo</a>
    <LiveRegions message={announcement} />
    <div className="app-layout">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">R</span><span>RSOUZA<small>CENTRAL DE CAMPANHAS</small></span></div>
      <nav className="desktop-nav" aria-label="Menu principal">{pageGroups.map(({ title, items }) => <div className="nav-group" key={title}>
        <span className="nav-group-title">{title}</span>
        {items.map(([key, label]) => <button key={key} className={page === key ? 'nav-active' : ''} aria-current={page === key ? 'page' : undefined} onClick={() => changePage(key)}>{label}</button>)}
      </div>)}</nav>
      <label className="mobile-nav"><span>Navegar para</span><select aria-label="Navegar para" value={page} onChange={event => changePage(event.target.value)}>{pageGroups.map(group => <optgroup label={group.title} key={group.title}>{group.items.map(([key, label]) => <option value={key} key={key}>{label}</option>)}</optgroup>)}</select></label>
    </aside>
    <div className="workspace">
      <header className="topbar"><span className="company-context"><small>Empresa de demonstração</small>{user.company}</span><div><span className="avatar">A</span><span>{user.username}</span><button className="text-button" disabled={busy} onClick={async () => {
        setBusy(true);
        try { await api('logout', 'POST'); setUser(null); setNotice(null); setModal(null); setConfirmation(null); }
        catch (error) { report(error); } finally { setBusy(false); }
      }}>Sair</button></div></header>
      <main id="conteudo-principal" tabIndex={-1} className="content">
        {page !== 'whatsapp-individual' && (
          <div className="demo-banner"><strong>DEMONSTRAÇÃO</strong><span>“Enviado” é simulado; não há envios reais nem confirmações do WhatsApp.</span></div>
        )}
        <div className="page-heading"><div><h1>{pageTitle}</h1><p>{{
          dashboard: 'Acompanhe clientes, campanhas e interações.',
          clients: 'Cadastre empresas no MariaDB. O público e o consentimento de campanhas ainda usam a base SQLite legada.',
          employees: 'Gerencie responsáveis e atendentes.',
          campaigns: 'Crie e simule campanhas com clientes SQLite; clientes MariaDB não são transferidos automaticamente.',
          channels: 'Canais disponíveis para as campanhas.',
          pieces: 'Metadados das peças vinculadas às campanhas.',
          publications: 'Publicações simuladas por canal.',
          receives: 'Destinatários e status das simulações.',
          interactions: 'Registre respostas e atendimentos.',
          database: 'Tabelas salvas no SQLite (somente leitura).',
          'whatsapp-individual': 'Envie uma mensagem direta e acompanhe o status da entrega.',
        }[page]}</p></div>
          {titles[page] && page !== 'receives' ? <button className="primary" disabled={busy} onClick={() => open(page)}>{page === 'whatsapp-individual' ? '+ Nova mensagem' : `+ Cadastrar ${titles[page]}`}</button> : <button className="secondary" disabled={loading} onClick={() => reload().catch(report)}>{loading ? 'Atualizando...' : '↻ Atualizar'}</button>}
        </div>
        {notice && <div className={`notice ${notice.error ? 'error' : 'success'}`}>{notice.text}</div>}
        {page === 'dashboard' && data.dashboard && <>
          <div className="stats">{[
            ['Empresas cadastradas', data.dashboard.clientes, '', '♙'],
            ['Campanhas', data.dashboard.campanhas, `${data.dashboard.agendadas} ${data.dashboard.agendadas === 1 ? 'agendada' : 'agendadas'}`, '↗'],
            ['Recebimentos simulados', data.dashboard.simulacoes, '', '▤'],
            ['Interações', data.dashboard.interacoes, '', '♡'],
          ].map(([title, value, subtitle, icon]) => <article className="stat" key={title}><span className="stat-icon">{icon}</span><p>{title}</p><strong>{value}</strong>{subtitle && <small>{subtitle}</small>}</article>)}</div>
          <div className="dashboard-grid"><section className="card"><div className="card-heading"><h2>Campanhas recentes</h2><button className="text-button" onClick={() => changePage('campaigns')}>Ver todas →</button></div><div className="table-scroll" tabIndex={0} role="region" aria-label="Campanhas recentes"><table><caption className="sr-only">Campanhas recentes</caption><thead><tr><th scope="col">Campanha</th><th scope="col">Responsável</th><th scope="col">Execução</th></tr></thead><tbody>{data.dashboard.recentes.map(row => <tr key={row.ID_CAMPANHA}><td><strong>{row.titulo_oferta}</strong><small>{date(row.data_agendamento)}</small></td><td>{row.responsavel_nome}</td><td>{badge(row.envio_mensagens)}</td></tr>)}</tbody></table></div></section>
            <section className="flow-card"><h2>Como funciona</h2><ol><li>Cadastre o cliente</li><li>Filtre por perfil e gasto</li><li>Defina responsável e canais</li><li>Simule a campanha e registre o atendimento</li></ol><button className="primary" onClick={() => { changePage('campaigns'); open('campaigns'); }}>Criar campanha →</button></section></div>
          <div className="privacy-card"><strong>Dados fictícios</strong><p>Gastos são informados manualmente; não há histórico comercial. Não contate os telefones de exemplo.</p></div>
        </>}
        
        {page === 'database' && data.database.map(table => <section className="card database-table" key={table.name}>
          <div className="card-heading"><h2>{table.name}</h2><span className="badge">{table.count} registro(s)</span></div>
          <p className="help-text database-meta">{table.columns.map(column => `${column.name}${column.pk ? ` (PK ${column.pk})` : ''}`).join(' • ')}{table.foreignKeys.length > 0 && <><br />Relacionamentos: {table.foreignKeys.map(key => `${key.from} → ${key.table}.${key.to}`).join(' • ')}</>}</p>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={`Tabela ${table.name}`}><table><caption className="sr-only">Tabela {table.name}</caption><thead><tr>{table.columns.map(column => <th scope="col" key={column.name}>{column.name}</th>)}</tr></thead><tbody>{table.rows.map((row, index) => <tr key={index}>{table.columns.map(column => <td className="database-cell" key={column.name}>{String(row[column.name] ?? 'NULL')}</td>)}</tr>)}</tbody></table></div>{!table.rows.length && <p className="empty">Tabela vazia.</p>}
        </section>)}
        {!['dashboard', 'database'].includes(page) && <>
          {page === 'clients' && <section className="card filter-card"><details className="filter-disclosure">
            <summary><span className="filter-title">Segmentação por perfil e gasto</span><span className="filter-state">{activeFilterCount ? `${activeFilterCount} ${activeFilterCount === 1 ? 'critério preenchido' : 'critérios preenchidos'}` : '4 critérios disponíveis'}</span></summary>
            <div className="filter-content">{filterFields(filters, setFilters)}<div className="actions"><button className="primary small" disabled={busy} onClick={() => act(async () => { setFilteredClients(await api(`clients?${new URLSearchParams(filters)}`)); setAppliedFilters({ ...filters }); }, 'Filtros aplicados.')}>Aplicar filtros</button><button className="secondary small" onClick={() => { setFilteredClients(null); setAppliedFilters(null); setFilters({ interesse: '', preferencia: '', gasto_min: '', gasto_max: '' }); }}>Limpar filtros</button></div><p className="help-text">Os filtros são combinados com E: o cliente precisa atender a todos os critérios preenchidos.</p></div>
          </details></section>}
          <div className="toolbar"><input aria-label="Buscar registros" placeholder="Buscar nos registros..." value={search} onChange={event => setSearch(event.target.value)} /><span>{rows.length} registro(s)</span></div>
          {page === 'clients' && <p id="client-table-scroll-hint" className="scroll-hint">No celular, deslize a tabela para ver todos os campos e ações.</p>}
          <section className="card"><div className={`table-scroll ${page === 'clients' ? 'client-table-scroll' : ''}`} tabIndex={0} role="region" aria-label={`Tabela de ${pageTitle}`} aria-describedby={page === 'clients' ? 'client-table-scroll-hint' : undefined}><table className={page === 'clients' ? 'client-table' : undefined}><caption className="sr-only">{pageTitle}</caption><thead><tr>{{
            clients: ['Empresa / CNPJ', 'Contato e endereço', 'Perfil', 'Total gasto (demo)', 'Consentimento', 'Ações'],
            employees: ['Funcionário', 'Especialização', 'Supervisor', 'Ações'],
            campaigns: ['Campanha / responsável', 'Agendamento', 'Status / execução', 'Clientes / canais', 'Ações'],
            channels: ['ID / nome', 'Tipo', 'Ações'],
            pieces: ['Chave composta', 'Campanha', 'Arquivo / formato', 'Tipo', 'Ações'],
            publications: ['Publicação / campanha', 'Canal', 'Data / horário UTC', 'Conteúdo', 'Ações'],
            receives: ['Cliente / campanha', 'Status de envio', 'Data de envio simulado', 'Visualização manual', 'Ações'],
            interactions: ['Interação / cliente', 'Campanha', 'Atendente / data', 'Tipo / status', 'Ações'],
            'whatsapp-individual': ['Contato', 'Telefone', 'Status', 'Mensagem', 'Enviado em', 'Entregue em', 'Lida em', 'Ações'],
          }[page].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={keyOf(page, row)}>
            {page === 'clients' && <><td><strong>{row.razao_social}</strong><small>{row.CNPJ}</small><small>{row.nome_fantasia}</small></td><td>{row.email}{row.telefones.map(phone => <small key={phone.numero}>{phone.numero} • {phone.tipo || 'Tipo não informado'}</small>)}<small>{[row.rua, row.numero, row.bairro, row.cidade, row.cep, row.pais].filter(Boolean).join(', ')}</small></td><td><strong>Interesses</strong>{row.interesses.join(', ') || '—'}<small>Preferências: {row.preferencias.join(', ') || '—'}</small></td><td>{money(row.total_gasto)}</td><td>{badge(row.consentimento)}<small>{date(row.consentimento_atualizado_em)}</small></td><td><div className="actions wrap">
                <button className="secondary small" onClick={() => open(page, row)} disabled={busy}>Editar</button>
                <button className="secondary small" disabled title="A edição será habilitada quando o módulo de campanhas compartilhar esta fonte de dados.">
                  {row.consentimento === 'Revogado' ? 'Reconceder' : 'Revogar contato'}
                </button>
                <button className="text-button danger" onClick={() => remove(page, row)} disabled={busy}>Excluir</button>
            </div></td></>}
            {page === 'employees' && <><td><strong>{row.nome}</strong><small>#{row.ID_FUNCIONARIO}</small></td><td>{row.especializacao === 'RESPONSAVEL_DIVULGACAO' ? 'Responsável divulgação' : 'Atendente WhatsApp'}</td><td>{row.supervisor_nome || '—'}</td><td>{controls(page, row)}</td></>}
            {page === 'campaigns' && <><td><strong>{row.titulo_oferta}</strong><small>#{row.ID_CAMPANHA} • {row.responsavel_nome}</small></td><td>{date(row.data_agendamento)}</td><td>{badge(row.status)}<small>{badge(row.envio_mensagens)}</small></td><td>{row.destinatarios} cliente(s)<small>{row.canais.length} canal(is) • {row.simulados} simulado(s)</small></td><td><div className="actions wrap">
              {['Rascunho', 'Agendada'].includes(row.envio_mensagens) && <button className="secondary small" disabled={busy} onClick={() => open(page, row)}>Editar</button>}
              {row.status === 'Ativo' && ['Rascunho', 'Agendada'].includes(row.envio_mensagens) && <button className="secondary small demo-btn" disabled={busy} onClick={() => confirm('Simular campanha (Demonstração)?', '⚠️ Esta é uma SIMULAÇÃO DEMONSTRATIVA.\n\n• RECEBE será marcado como "Enviado" apenas em simulação.\n• Serão criadas publicações para os canais selecionados.\n• NENHUMA mensagem real será enviada pelo WhatsApp.\n• Não há integração com Evolution API neste processo.\n\nDeseja prosseguir com a simulação?', () => api(`campaigns/${row.ID_CAMPANHA}/simulate`, 'POST'), 'Simulação concluída. Consulte Recebimentos e Publicações.')}>Simular (Demonstração)</button>}
              {['Rascunho', 'Agendada'].includes(row.envio_mensagens) && <button className="text-button danger" disabled={busy} onClick={() => confirm('Cancelar campanha?', 'A campanha ficará Inativa e não será processada pelo agendador.', () => api(`campaigns/${row.ID_CAMPANHA}/cancel`, 'POST'), 'Campanha cancelada.')}>Cancelar</button>}
              {['Rascunho', 'Cancelada'].includes(row.envio_mensagens) && row.simulados === 0 && <button className="text-button danger" disabled={busy} onClick={() => remove(page, row)}>Excluir</button>}
              <button className="text-button" onClick={() => { changePage('receives'); setSearch(row.titulo_oferta); }}>Destinatários →</button>
            </div></td></>}
            {page === 'channels' && <><td><strong>{row.nome}</strong><small>#{row.ID_CANAL}</small></td><td>{row.tipo || '—'}</td><td>{controls(page, row)}</td></>}
            {page === 'pieces' && <><td><strong>({row.ID_CAMPANHA}, {row.numero_peca})</strong></td><td>{row.titulo_oferta}</td><td>{row.nome_arquivo}<small>{row.formato}</small></td><td>{row.tipo || '—'}</td><td>{pendingCampaigns.some(c => c.ID_CAMPANHA === row.ID_CAMPANHA) ? controls(page, row) : 'Histórico preservado'}</td></>}
            {page === 'publications' && <><td><strong>#{row.ID_PUBLICACAO}</strong><small>{row.titulo_oferta}</small></td><td>{row.canal_nome}</td><td>{row.data_publicacao}<small>{row.horario} UTC</small></td><td className="content-cell">{row.conteudo || '—'}</td><td>{controls(page, row)}</td></>}
            {page === 'receives' && <><td><strong>{row.cliente_nome}</strong><small>{row.CNPJ_CLIENTE}</small><small>{row.titulo_oferta}</small></td><td>{badge(row.status_envio)}</td><td>{date(row.data_envio)}</td><td>{date(row.data_visualizacao)}</td><td>{row.status_envio === 'Enviado' && <div className="actions wrap"><button className="secondary small" onClick={() => open('interactions', null, { ID_CAMPANHA: row.ID_CAMPANHA, CNPJ_CLIENTE: row.CNPJ_CLIENTE })}>Registrar interação</button><button className="text-button" onClick={() => open('receives', row)}>Visualização manual</button>{row.telefones.map(phone => <a key={phone.numero} className="whatsapp" target="_blank" rel="noreferrer" href={`https://wa.me/${phone.numero}?text=${encodeURIComponent(row.mensagem)}`}>WhatsApp: {phone.numero} ↗</a>)}</div>}</td></>}
            {page === 'interactions' && <><td><strong>#{row.ID_INTERACAO} • {row.cliente_nome}</strong><small>{row.CNPJ_CLIENTE}</small></td><td>{row.titulo_oferta}</td><td>{row.atendente_nome}<small>{date(row.data_hora)}</small></td><td>{row.tipo_interacao || '—'}<small>{badge(row.status)}</small></td><td>{controls(page, row)}</td></>}
            {page === 'whatsapp-individual' && <><td><strong>{row.contactName || 'Contato'}</strong><small>{row.contactPhone || ''}</small></td><td>{row.contactPhone || '—'}</td><td>{badge(row.metaStatus || '—')}</td><td className="content-cell" style={{maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{row.renderedText || row.content || '—'}</td><td>{date(row.sentAt)}</td><td>{date(row.deliveredAt)}</td><td>{date(row.readAt)}</td><td><div className="actions wrap">
                {row.metaStatus === 'FAILED' && row.errorMessage && <span className="help-text" title={row.errorMessage}>⚠️ {row.errorMessage.substring(0, 50)}...</span>}
              </div></td></>}
          </tr>)}</tbody></table></div></section>
          {!rows.length && <div className="empty card"><h2>Nenhum registro encontrado</h2><p>Cadastre um registro, simule uma campanha ou ajuste os filtros.</p></div>}
          {['receives', 'interactions', 'publications', 'pieces'].includes(page) && <p className="help-text">Dados demonstrativos. WhatsApp apenas abre texto preenchido para confirmação manual. Não há envio, upload de peças, leitura ou resposta automática. Não contate os números fictícios; para contatos reais, obtenha autorização antes de enviar.</p>}
        </>}
      </main>
    </div>
    {modal && <Dialog labelledBy="modal-title" wide={['clients', 'campaigns', 'whatsapp-individual'].includes(modal.type)} busy={busy} onClose={() => setModal(null)}>
      <div className="card-heading"><h2 id="modal-title">{modal.type === 'whatsapp-individual' ? 'Enviar mensagem pelo WhatsApp' : `${modal.id !== null ? 'Editar' : 'Cadastrar'} ${titles[modal.type]}`}</h2><button className="text-button" aria-label="Fechar formulário" disabled={busy} onClick={() => setModal(null)}>✕</button></div>
      {notice?.error && <div className="notice error">{notice.text}</div>}
      <form onSubmit={save} aria-busy={busy}>
        {modal.type === 'clients' && <>
          <div className="form-section">
            <h3>Dados da Empresa</h3>
            <p className="section-hint">Obrigatórios: CNPJ, razão social e e-mail.</p>
            <div className="form-grid">
              <div className="field-group">
                <Input label="CNPJ" required maxLength={18} disabled={modal.id !== null} value={modal.values.CNPJ} onChange={value => field('CNPJ', value)} placeholder="00.000.000/0000-00" />
                <small className="field-hint">Formato: 00.000.000/0000-00 (14 dígitos)</small>
              </div>
              <Input label="Razão social" required maxLength={150} value={modal.values.razao_social} onChange={value => field('razao_social', value)} />
              <Input label="Nome fantasia" maxLength={100} value={modal.values.nome_fantasia} onChange={value => field('nome_fantasia', value)} />
              <Input label="E-mail" type="email" required maxLength={100} value={modal.values.email} onChange={value => field('email', value)} />
            </div>
          </div>
          
          <div className="form-section">
            <h3>Endereço</h3>
            <p className="section-hint">Todos os campos são opcionais.</p>
            <div className="form-grid">
              <Input label="Rua" maxLength={100} value={modal.values.rua} onChange={value => field('rua', value)} />
              <Input label="Número" maxLength={10} value={modal.values.numero} onChange={value => field('numero', value)} />
              <Input label="Bairro" maxLength={50} value={modal.values.bairro} onChange={value => field('bairro', value)} />
              <Input label="Cidade" maxLength={50} value={modal.values.cidade} onChange={value => field('cidade', value)} />
              <Input label="País" maxLength={50} value={modal.values.pais} onChange={value => field('pais', value)} />
              <Input label="CEP" maxLength={9} value={modal.values.cep} onChange={value => field('cep', value)} placeholder="00000-000" />
            </div>
          </div>

          <div className="form-section">
            <h3>Financeiro</h3>
            <Input label="Total gasto demonstrativo (R$)" required type="number" min="0" max="999999999.99" step="0.01" value={modal.values.total_gasto} onChange={value => field('total_gasto', value)} />
            <p className="help-text">Obrigatório. Informado manualmente, sem cálculo de vendas. Use 0 se não houver valor.</p>
          </div>

          <div className="form-section">
            <h3>Telefones</h3>
            <p className="section-hint">Opcional. Informe 55 + DDD + número; não repita telefones.</p>
            {modal.values.telefones.map((phone, index) => <div className="phone-row" key={index}>
              <Input label={`Telefone ${index + 1}`} required type="tel" maxLength={20} value={phone.numero} onChange={value => field('telefones', modal.values.telefones.map((item, i) => i === index ? { ...item, numero: value } : item))} placeholder="(11) 99999-9999" />
              <label className="select-wrapper">
                <select value={phone.tipo || ''} onChange={event => field('telefones', modal.values.telefones.map((item, i) => i === index ? { ...item, tipo: event.target.value } : item))}>
                  <option value="">Tipo</option>
                  <option value="Móvel">📱 Móvel</option>
                  <option value="Fixo">☎️ Fixo</option>
                </select>
              </label>
              <button type="button" className="btn-icon danger" title="Remover telefone" onClick={() => field('telefones', modal.values.telefones.filter((_, i) => i !== index))} aria-label="Remover telefone">🗑️</button>
            </div>)}
            <button type="button" className="btn-add" onClick={() => field('telefones', [...modal.values.telefones, { numero: '', tipo: 'Móvel' }])}>+ Adicionar telefone</button>
          </div>

          <div className="form-section">
            <h3>Perfil para segmentação</h3>
            <div className="form-grid">
              <div className="tag-field">
                <Input label="Interesses" value={modal.values.interesses_texto} onChange={value => field('interesses_texto', value)} placeholder="Ex: Filtros, Freios, Suspensão" />
                <div className="tag-suggestions"><span>Interesses existentes (clique para adicionar)</span>{interests.map(value => <button type="button" className="tag-suggestion" key={value} disabled={uniqueTags(modal.values.interesses_texto.split(',')).some(tag => tag.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR'))} onClick={() => appendTag('interesses_texto', value)}>{value}</button>)}</div>
              </div>
              <div className="tag-field">
                <Input label="Preferências" value={modal.values.preferencias_texto} onChange={value => field('preferencias_texto', value)} placeholder="Ex: WhatsApp, E-mail, Catálogo" />
                <div className="tag-suggestions"><span>Preferências existentes (clique para adicionar)</span>{preferences.map(value => <button type="button" className="tag-suggestion" key={value} disabled={uniqueTags(modal.values.preferencias_texto.split(',')).some(tag => tag.toLocaleLowerCase('pt-BR') === value.toLocaleLowerCase('pt-BR'))} onClick={() => appendTag('preferencias_texto', value)}>{value}</button>)}</div>
              </div>
            </div>
            <p className="help-text">Perfil automático. Interesses e preferências são opcionais; use as sugestões ou separe novos termos por vírgula. Duplicatas são removidas ao salvar.</p>
          </div>
        </>}
        {modal.type === 'employees' && <>
          <div className="form-section">
            <h3>Dados do Funcionário</h3>
            <p className="help-text">⚠️ Cada funcionário deve pertencer a exatamente uma especialização. A supervisão não pode formar ciclos. A especialização é imutável após a criação.</p>
            <Input label="Nome do funcionário" required maxLength={100} value={modal.values.nome} onChange={value => field('nome', value)} />
            
            <div className="form-grid">
              <label className="field-group">
                <span>Especialização</span>
                <select disabled={modal.id !== null} value={modal.values.especializacao} onChange={event => { field('especializacao', event.target.value); field('ID_SUPERVISOR', ''); }}>
                  <option value="RESPONSAVEL_DIVULGACAO">📋 Responsável divulgação</option>
                  <option value="ATENDENTE_WHATSAPP">💬 Atendente WhatsApp</option>
                </select>
              </label>
              
              {modal.values.especializacao === 'RESPONSAVEL_DIVULGACAO' && (
                <label className="field-group">
                  <span>Supervisor (opcional)</span>
                  <select value={modal.values.ID_SUPERVISOR || ''} onChange={event => field('ID_SUPERVISOR', event.target.value)}>
                    <option value="">Sem supervisor</option>
                    {responsible.filter(row => row.ID_FUNCIONARIO !== modal.id).map(row => <option key={row.ID_FUNCIONARIO} value={row.ID_RESPONSAVEL}>{row.nome}</option>)}
                  </select>
                </label>
              )}
            </div>
          </div>
        </>}
        {modal.type === 'campaigns' && <>
          <div className="form-section">
            <h3>Informações Básicas</h3>
            <Input label="Título da oferta" required maxLength={100} value={modal.values.titulo_oferta} onChange={value => field('titulo_oferta', value)} placeholder="Ex: Semana da manutenção — filtros e freios" />
            
            <label className="field-group full-width">
              <span>Mensagem</span>
              <textarea required maxLength={4000} rows={5} value={modal.values.texto_mensagem} onChange={event => field('texto_mensagem', event.target.value)} placeholder="Use {nome} para personalizar com o nome do cliente..." />
              <small className="field-hint">Use {'{nome}'} para inserir o nome fantasia ou razão social do cliente.</small>
            </label>
          </div>

          <div className="form-section">
            <h3>Configuração de Execução</h3>
            <p className="section-hint">Status indica se a campanha está ativa; execução define se está em rascunho, agendada ou cancelada.</p>
            <div className="form-grid">
              <label className="field-group">
                <span>Responsável divulgação</span>
                <select required value={modal.values.ID_RESPONSAVEL} onChange={event => field('ID_RESPONSAVEL', event.target.value)}>
                  <option value="">Selecione</option>
                  {responsible.map(row => <option key={row.ID_RESPONSAVEL} value={row.ID_RESPONSAVEL}>{row.nome}</option>)}
                </select>
              </label>
              
              <label className="field-group">
                <span>Status</span>
                <select value={modal.values.status} onChange={event => field('status', event.target.value)}>
                  <option value="Ativo">✅ Ativo</option>
                  <option value="Inativo">⏸️ Inativo</option>
                </select>
              </label>
              
              <label className="field-group">
                <span>Execução demonstrativa</span>
                <select value={modal.values.envio_mensagens} onChange={event => {
                  field('envio_mensagens', event.target.value);
                  if (event.target.value === 'Cancelada') field('status', 'Inativo');
                  if (event.target.value === 'Agendada') field('status', 'Ativo');
                }}>
                  <option value="Rascunho">📝 Rascunho</option>
                  <option value="Agendada">⏰ Agendada</option>
                  <option value="Cancelada">❌ Cancelada</option>
                </select>
              </label>
              
              {modal.values.envio_mensagens === 'Agendada' && (
                <label className="field-group">
                  <span>Data e hora local do agendamento</span>
                  <Input type="datetime-local" step="0.001" required value={modal.values.data_agendamento} onChange={value => field('data_agendamento', value)} />
                </label>
              )}
            </div>
          </div>

          <div className="form-section">
            <h3>Canais obrigatórios (UTILIZA)</h3>
            <p className="section-hint">Selecione ao menos um canal para vincular à campanha.</p>
            <div className="selection-list" tabIndex={0} role="group" aria-label="Canais disponíveis">
              {data.channels.map(channel => <label className="checkbox" key={channel.ID_CANAL}>
                <input type="checkbox" checked={modal.values.canais.includes(channel.ID_CANAL)} onChange={event => toggle('canais', channel.ID_CANAL, event.target.checked)} />
                {channel.nome}
              </label>)}
            </div>
          </div>

          <div className="form-section">
            <h3>Público-alvo</h3>
            <p className="help-text">Selecione clientes manualmente ou use filtros para selecionar automaticamente clientes com consentimento.</p>
            <div className="form-grid">
              <label className="field-group">
                <span>Filtros</span>
                <div className="filter-inline">{filterFields(audienceFilter, setAudienceFilter, { interests: campaignInterests, preferences: campaignPreferences })}</div>
              </label>
            </div>
            
            <button type="button" className="btn-secondary small" disabled={busy} onClick={async () => {
              setBusy(true);
              try { 
                const clients = await api(`campaign-clients?consentidos=1&${new URLSearchParams(audienceFilter)}`);
                field('clientes', clients.map(client => client.CNPJ)); 
                setNotice({ text: `${clients.length} cliente(s) com consentimento selecionado(s).` }); 
              }
              catch (error) { report(error); } finally { setBusy(false); }
            }}>🔍 Selecionar público pelos filtros</button>
            
            {/* Contadores de destinatários */}
            {(() => {
              const selectedClients = data.campaignClients.filter(c => 
                c.consentimento === 'Concedido' && modal.values.clientes.includes(c.CNPJ)
              );
              const withPhone = selectedClients.filter(c => c.telefones && c.telefones.length > 0);
              const withoutPhone = selectedClients.filter(c => !c.telefones || c.telefones.length === 0);
              return (
                <div style={{display: 'flex', gap: '16px', flexWrap: 'wrap', margin: '8px 0', padding: '12px', background: '#f5f5f5', borderRadius: '6px', border: '1px solid #e0e0e0'}}>
                  <div style={{fontWeight: 600, color: '#333'}}>📋 Total selecionados: <span style={{color: '#0066cc'}}>{selectedClients.length}</span></div>
                  <div style={{fontWeight: 600, color: '#2e7d32'}}>📱 Com telefone: <span style={{color: '#2e7d32'}}>{withPhone.length}</span></div>
                  <div style={{fontWeight: 600, color: '#c62828'}}>⚠️ Sem telefone: <span style={{color: '#c62828'}}>{withoutPhone.length}</span></div>
                </div>
              );
            })()}
            
            <button type="button" className="btn-secondary small" disabled={busy} onClick={async () => {
              setBusy(true);
              try { 
                const clients = await api(`campaign-clients?consentidos=1&${new URLSearchParams(audienceFilter)}`);
                field('clientes', clients.map(client => client.CNPJ)); 
                setNotice({ text: `${clients.length} cliente(s) com consentimento selecionado(s).` }); 
              }
              catch (error) { report(error); } finally { setBusy(false); }
            }}>🔍 Selecionar público pelos filtros</button>
            
            {/* Pré-visualização da mensagem personalizada */}
            {(() => {
              const selectedClients = data.campaignClients.filter(c => 
                c.consentimento === 'Concedido' && modal.values.clientes.includes(c.CNPJ)
              );
              const withPhone = selectedClients.filter(c => c.telefones && c.telefones.length > 0);
              if (withPhone.length === 0 || !modal.values.texto_mensagem) return null;
              
              const previewClients = withPhone.slice(0, 3);
              return (
                <div style={{marginTop: '16px', padding: '12px', background: '#fff8e1', border: '1px solid #ffcc02', borderRadius: '6px'}}>
                  <div style={{fontWeight: 600, color: '#f57c00', marginBottom: '8px'}}>📝 Pré-visualização da mensagem (até 3 destinatários):</div>
                  <div style={{fontSize: '13px', lineHeight: 1.6}}>
                    {previewClients.map((client, idx) => {
                      const nome = client.nome_fantasia || client.razao_social || 'Cliente';
                      const mensagem = modal.values.texto_mensagem.replace(/\{nome\}/g, nome);
                      return (
                        <div key={client.CNPJ} style={{marginBottom: '8px', padding: '8px', background: '#fff', borderRadius: '4px', border: '1px solid #ffe0b2'}}>
                          <strong style={{color: '#e65100'}}>{idx + 1}. {nome}:</strong>
                          <div style={{marginTop: '4px', color: '#333', whiteSpace: 'pre-wrap'}}>{mensagem}</div>
                        </div>
                      );
                    })}
                    {withPhone.length > 3 && (
                      <div style={{marginTop: '8px', color: '#f57c00', fontStyle: 'italic'}}>... e mais {withPhone.length - 3} destinatário(s) com telefone.</div>
                    )}
                  </div>
                </div>
              );
            })()}
            
            <p className="help-text">{modal.values.clientes.length} cliente(s) selecionado(s). A seleção fica gravada em RECEBE e não muda se o perfil for editado depois.</p>
            
            <div className="selection-list" tabIndex={0} role="group" aria-label="Clientes com consentimento">
              {data.campaignClients.filter(client => client.consentimento === 'Concedido').map(client => <label className="checkbox" key={client.CNPJ}>
                <input type="checkbox" checked={modal.values.clientes.includes(client.CNPJ)} onChange={event => toggle('clientes', client.CNPJ, event.target.checked)} />
                {client.razao_social} • {money(client.total_gasto)}
                {client.telefones && client.telefones.length > 0 ? <span style={{color: '#2e7d32', marginLeft: '8px'}}>📱</span> : <span style={{color: '#c62828', marginLeft: '8px'}}>⚠️</span>}
              </label>)}
            </div>
            
            <p className="demo-note">⚠️ Exige ao menos um cliente e um canal. O agendador funciona com o servidor ligado. Peças são cadastradas separadamente após salvar.</p>
            <p className="demo-note" style={{color: '#c62828', fontWeight: 600}}>⚠️ LEMBRETE: A simulação apenas marca RECEBE como "Enviado" e cria publicações. NENHUMA mensagem real é enviada pelo WhatsApp (Evolution API não é chamada).</p>
          </div>
        </>}
        {modal.type === 'channels' && <>
          <div className="form-section">
            <h3>Dados do Canal</h3>
            <Input label="Nome do canal" required maxLength={50} value={modal.values.nome} onChange={value => field('nome', value)} placeholder="Ex: WhatsApp Business, E-mail Marketing" />
            <Input label="Tipo do canal" maxLength={50} value={modal.values.tipo} onChange={value => field('tipo', value)} placeholder="Ex: Mensageria, E-mail, Redes Sociais" />
          </div>
        </>}
        {modal.type === 'pieces' && <>
          <div className="form-section">
            <h3>Metadados da Peça</h3>
            <label>Campanha<select required disabled={modal.id !== null} value={modal.values.ID_CAMPANHA} onChange={event => field('ID_CAMPANHA', event.target.value)}><option value="">Selecione</option>{pendingCampaigns.map(c => <option key={c.ID_CAMPANHA} value={c.ID_CAMPANHA}>{c.titulo_oferta}</option>)}</select></label>
            <div className="form-grid">
              <Input label="Número da peça" type="number" min="1" step="1" required disabled={modal.id !== null} value={modal.values.numero_peca} onChange={value => field('numero_peca', value)} />
              
              <label className="field-group">
                <span>Formato</span>
                <select value={modal.values.formato} onChange={event => field('formato', event.target.value)}>
                  <option value="PNG">🖼️ PNG</option>
                  <option value="PDF">📄 PDF</option>
                  <option value="MP4">🎬 MP4</option>
                </select>
              </label>
            </div>
            
            <Input label="Tipo da peça" maxLength={50} value={modal.values.tipo} onChange={value => field('tipo', value)} placeholder="Ex: Banner, Folder, Vídeo" />
            <Input label="Nome do arquivo" required maxLength={100} value={modal.values.nome_arquivo} onChange={value => field('nome_arquivo', value)} placeholder="Ex: banner-campanha-01.png" />
            
            <p className="help-text">📌 Cadastro de metadados somente; não há upload nem envio de arquivo. O número pode se repetir em campanhas diferentes.</p>
          </div>
        </>}
        {modal.type === 'publications' && <>
          <div className="form-section">
            <h3>Publicação</h3>
            <p className="section-hint">Data e horário são registrados em UTC.</p>
            <div className="form-grid">
              <label className="field-group">
                <span>Campanha</span>
                <select required disabled={modal.id !== null} value={modal.values.ID_CAMPANHA} onChange={event => { field('ID_CAMPANHA', event.target.value); field('ID_CANAL', ''); }}>
                  <option value="">Selecione</option>
                  {data.campaigns.map(c => <option key={c.ID_CAMPANHA} value={c.ID_CAMPANHA}>{c.titulo_oferta}</option>)}
                </select>
              </label>
              
              <label className="field-group">
                <span>Canal utilizado pela campanha</span>
                <select required value={modal.values.ID_CANAL} onChange={event => field('ID_CANAL', event.target.value)}>
                  <option value="">Selecione</option>
                  {data.channels.filter(channel => data.campaigns.find(c => c.ID_CAMPANHA === Number(modal.values.ID_CAMPANHA))?.canais.includes(channel.ID_CANAL)).map(channel => <option key={channel.ID_CANAL} value={channel.ID_CANAL}>{channel.nome}</option>)}
                </select>
              </label>
            </div>
            
            <div className="form-grid">
              <Input label="Data de publicação UTC" type="date" required value={modal.values.data_publicacao} onChange={value => field('data_publicacao', value)} />
              <Input label="Horário UTC" type="time" step="1" required value={modal.values.horario} onChange={value => field('horario', value)} />
            </div>
            
            <label className="field-group full-width">
              <span>Conteúdo</span>
              <textarea maxLength={10000} rows={5} value={modal.values.conteudo || ''} onChange={event => field('conteudo', event.target.value)} placeholder="Conteúdo da publicação..." />
            </label>
          </div>
        </>}
        {modal.type === 'interactions' && <>
          <div className="form-section">
            <h3>Interação WhatsApp</h3>
            <p className="help-text">💡 Cada resposta tem seu próprio ID; várias interações podem pertencer ao mesmo cliente e campanha. Atendimento e respostas são registrados manualmente.</p>
            <label className="field-group">
              <span>Cliente e campanha simulada</span>
              <select required value={modal.values.ID_CAMPANHA && modal.values.CNPJ_CLIENTE ? `${modal.values.ID_CAMPANHA}/${modal.values.CNPJ_CLIENTE}` : ''} onChange={event => {
                const [campaign, cnpj] = event.target.value.split('/');
                field('ID_CAMPANHA', campaign); field('CNPJ_CLIENTE', cnpj || '');
              }}>
                <option value="">Selecione um recebimento simulado</option>
                {sent.map(row => <option key={keyOf('receives', row)} value={keyOf('receives', row)}>{row.cliente_nome} • {row.titulo_oferta}</option>)}
              </select>
            </label>
            
            <div className="form-grid">
              <label className="field-group">
                <span>Atendente WhatsApp</span>
                <select required value={modal.values.ID_ATENDENTE} onChange={event => field('ID_ATENDENTE', event.target.value)}>
                  <option value="">Selecione</option>
                  {attendants.map(row => <option key={row.ID_ATENDENTE} value={row.ID_ATENDENTE}>{row.nome}</option>)}
                </select>
              </label>
              
              <Input label="Data e hora local da interação" type="datetime-local" step="0.001" required value={modal.values.data_hora} onChange={value => field('data_hora', value)} />
            </div>
            
            <div className="form-grid">
              <Input label="Tipo de interação" maxLength={50} value={modal.values.tipo_interacao} onChange={value => field('tipo_interacao', value)} placeholder="Ex: Dúvida, Interesse, Reclamação" />
              <Input label="Status da interação" required maxLength={30} value={modal.values.status} onChange={value => field('status', value)} placeholder="Ex: Em atendimento, Resolvido" />
            </div>
          </div>
        </>}
        {modal.type === 'receives' && <>
          <div className="form-section">
            <h3>Visualização Demonstrativa</h3>
            <p className="help-text">📝 Campo opcional. Deixe vazio para remover. Não indica leitura real no WhatsApp; é um registro manual de demonstração.</p>
            <Input label="Visualização demonstrativa (data e hora local)" type="datetime-local" step="0.001" value={modal.values.data_visualizacao} onChange={value => field('data_visualizacao', value)} />
          </div>
        </>}
        {modal.type === 'whatsapp-individual' && <>
          <div className="form-section">
            <div className="whatsapp-form-heading">
              <span className="whatsapp-status-dot" aria-hidden="true"></span>
              <div>
                <h3>Nova conversa</h3>
                <p>O envio é realizado em tempo real pela Evolution API.</p>
              </div>
            </div>

            <div className="whatsapp-recipient-grid">
              <label className="field-group">
                <span>Contato cadastrado</span>
                <select value={modal.values.contactId || ''} onChange={event => {
                  const selected = event.target.value;
                  if (selected) {
                    const contact = contacts.find(c => c.id === selected);
                    if (contact) {
                      field('phone', contact.phone);
                      field('name', contact.name);
                    }
                  } else {
                    field('phone', '');
                    field('name', '');
                  }
                  field('contactId', selected);
                }}>
                  <option value="">Nenhum — informar manualmente</option>
                  {contacts.length > 0 ? (
                    contacts.map(contact => <option key={contact.id} value={contact.id}>{contact.name || 'Sem nome'} • {contact.phone}</option>)
                  ) : (
                    <option value="" disabled>Não há contatos cadastrados</option>
                  )}
                </select>
              </label>

              <label className="field-group">
                <span>Telefone com país e DDD</span>
                <input required type="tel" inputMode="tel" maxLength={20} value={modal.values.phone} onChange={event => field('phone', event.target.value)} placeholder="5511999999999" aria-describedby="whatsapp-phone-hint" />
                <small id="whatsapp-phone-hint" className="field-hint">Exemplo: 55 + DDD + número, somente usado para o destinatário.</small>
              </label>
            </div>

            <label className="field-group full-width">
              <span>Nome do contato <em>(opcional)</em></span>
              <input value={modal.values.name} onChange={event => field('name', event.target.value)} maxLength={100} placeholder="Ex.: Oficina Central" />
            </label>

            <div className="whatsapp-message-grid">
              <label className="field-group">
                <span>Mensagem</span>
                <textarea required maxLength={4096} rows={7} value={modal.values.message} onChange={event => field('message', event.target.value)} placeholder="Escreva a mensagem que será enviada..." aria-describedby="whatsapp-message-hint" />
                <div className="message-counter">
                  <small id="whatsapp-message-hint" className="field-hint">Texto livre. Revise nomes, valores e links antes do envio.</small>
                  <small className={`field-hint ${modal.values.message?.length > 4000 ? 'counter-warning' : ''}`}>{modal.values.message?.length || 0}/4096</small>
                </div>
              </label>

              <aside className="whatsapp-preview" aria-label="Prévia da mensagem">
                <span>Prévia</span>
                <div className="whatsapp-preview-bubble">
                  {modal.values.message?.trim() || 'Sua mensagem aparecerá aqui.'}
                </div>
              </aside>
            </div>

            <div className="whatsapp-options">
              <label className="field-group">
                <span>Intervalo antes do envio</span>
                <input type="number" min="0" max="60000" inputMode="numeric" value={modal.values.delay} onChange={event => field('delay', event.target.value)} placeholder="0 ms" />
                <small className="field-hint">Atraso opcional em milissegundos.</small>
              </label>
              <label className="field-group">
                <span>Prévia de links</span>
                <select value={String(modal.values.linkPreview)} onChange={event => field('linkPreview', event.target.value === 'true')}>
                  <option value="false">Desativada</option>
                  <option value="true">Ativada</option>
                </select>
              </label>
            </div>

            <div className="whatsapp-real-warning" role="note">
              <strong>Envio real</strong>
              <span>Esta ação entrega a mensagem ao destinatário. Confirme o número e tenha autorização para contato.</span>
            </div>
          </div>
        </>}
        <div className="form-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setModal(null)}>Cancelar</button><button className="primary" disabled={busy || (modal.type === 'whatsapp-individual' && (!String(modal.values.phone || '').replace(/\D/g, '') || !String(modal.values.message || '').trim()))}>{busy ? 'Enviando...' : modal.type === 'whatsapp-individual' ? 'Enviar agora' : 'Salvar'}</button></div>
      </form>
    </Dialog>}
    {confirmation && <Dialog role="alertdialog" labelledBy="confirm-title" describedBy="confirm-detail" busy={busy} onClose={() => setConfirmation(null)}>
      <h2 id="confirm-title">{confirmation.title}</h2><p id="confirm-detail">{confirmation.detail}</p>{notice?.error && <div className="notice error">{notice.text}</div>}<div className="form-actions"><button className="secondary" disabled={busy} onClick={() => setConfirmation(null)}>Voltar</button><button className="primary" disabled={busy} onClick={() => {
      const current = confirmation;
      act(async () => { await current.work(); setConfirmation(null); }, current.message);
    }}>{busy ? 'Processando...' : 'Confirmar'}</button></div></Dialog>}
  </div>
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
