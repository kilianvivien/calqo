import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  History,
  ImagePlus,
  Languages,
  Layers,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  WandSparkles,
  X,
} from 'lucide-react';
import {
  agentHost,
  clipboard,
  dialog,
  type AgentId,
  type AgentChat,
  type Installed,
  type ChatLine,
} from '@/lib/adapters';
import { GlassButton } from '@/components/glass';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useHistoryStore } from '@/lib/state/historyStore';
import { useProjectStore } from '@/lib/state/projectStore';
import { flattenLayers } from '@/editor/utils/layers';
import { Conversation, fresh } from '@/editor/agents/chat';
import { SkillDownloads } from './SkillDownloads';
import './agent.css';

const names = {
  vibe: 'Mistral Vibe',
  codex: 'Codex',
  agy: 'Antigravity',
  claude: 'Claude Code',
};
const agents: AgentId[] = ['vibe', 'codex', 'agy'];
function useInstalled() {
  const [installed, set] = useState<Installed | null>(null);
  function refresh() {
    void agentHost
      .list()
      .then(set)
      .catch(() => set(null));
  }
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  return { installed, refresh };
}
export function AgentSetup() {
  const { t } = useTranslation('editor');
  const { installed } = useInstalled();
  if (!agentHost.available) return null;
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{t('chat.title')}</h3>
      {[...agents, 'claude' as const].map((id) => (
        <div key={id} className="flex items-center justify-between text-xs">
          <span>{names[id]}</span>
          <span className="text-[var(--calqo-text-2)]">
            {t(
              id === 'claude'
                ? 'chat.external'
                : installed?.[id]
                  ? 'chat.installed'
                  : 'chat.missing',
            )}
          </span>
        </div>
      ))}
      <p className="text-xs text-[var(--calqo-text-2)]">{t('chat.settings')}</p>
    </div>
  );
}
function Mark() {
  return (
    <div className="agent-mark" aria-hidden>
      <Sparkles size={25} strokeWidth={1.7} />
    </div>
  );
}
function Message({ line }: { line: ChatLine }) {
  const { t } = useTranslation('editor');
  if (line.kind === 'thought')
    return (
      <details className="agent-muted">
        <summary>{t('chat.thinking')}</summary>
        {line.text}
      </details>
    );
  if (line.kind === 'tool') {
    const tool = line.text.match(
      /calqo_(apply_and_preview|apply_operations|get_preview|get_status|get_guide|insert_image|validate_operations|request_control)\b/,
    )?.[1];
    return (
      <div className="agent-tool">
        <div className="flex items-center gap-2">
          {line.status === 'failed' ? (
            <X size={14} />
          ) : line.status === 'completed' || line.preview ? (
            <Check size={14} />
          ) : (
            <WandSparkles size={14} />
          )}
          <span>{tool ? t('chat.' + tool) : line.text}</span>
        </div>
        {line.preview && (
          <img
            alt={t('chat.get_preview')}
            src={'data:image/png;base64,' + line.preview}
          />
        )}
      </div>
    );
  }
  return (
    <div className={'agent-line ' + line.kind}>
      {line.kind === 'agent'
        ? line.text
            .split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
            .map((s, i) =>
              s.startsWith('**') ? (
                <strong key={i}>{s.slice(2, -2)}</strong>
              ) : s.startsWith('`') ? (
                <code key={i}>{s.slice(1, -1)}</code>
              ) : (
                s
              ),
            )
        : line.text}
    </div>
  );
}

function Setup({
  agent,
  auth,
  refresh,
}: {
  agent: AgentId;
  auth: boolean;
  refresh: () => void;
}) {
  const { t } = useTranslation('editor');
  const [copied, set] = useState(false);
  const command = auth
    ? { vibe: 'vibe', codex: 'codex login', agy: 'agy' }[agent]
    : {
        vibe: 'uv tool install mistral-vibe',
        codex: 'npm install -g @openai/codex @agentclientprotocol/codex-acp',
        agy: 'agy acp --help',
      }[agent];
  return (
    <div className="agent-card space-y-2">
      <strong>
        {t(auth ? 'chat.auth' : 'chat.install', { agent: names[agent] })}
      </strong>
      <p className="agent-muted">
        {t(!auth && agent === 'agy' ? 'chat.agy' : 'chat.terminal')}
      </p>
      <button
        className="agent-command"
        onClick={() => void clipboard.writeText(command).then(set)}
      >
        <code>{command}</code>
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      <GlassButton onClick={refresh}>
        <RefreshCw size={13} />
        {t('chat.retry')}
      </GlassButton>
    </div>
  );
}

interface Props {
  projectId: string;
  visible: boolean;
  wide: boolean;
  toggle: () => void;
  attention: (v: boolean) => void;
}
export function AgentPane(props: Props) {
  const { t } = useTranslation('editor');
  if (!agentHost.available)
    return (
      <div className="agent-panel overflow-y-auto p-4">
        <div className="agent-welcome">
          <Mark />
          <h2>{t('chat.desktop')}</h2>
          <p>{t('chat.browser')}</p>
        </div>
        <div className="agent-card">
          <SkillDownloads />
        </div>
      </div>
    );
  return <DesktopChat {...props} />;
}

function DesktopChat({ projectId, visible, wide, toggle, attention }: Props) {
  const { t } = useTranslation('editor');
  const { installed, refresh } = useInstalled();
  const [session, change] = useState(() => new Conversation(fresh(projectId)));
  const {
    chat,
    busy,
    approvals,
    granted,
    options,
    error,
    images,
    queue,
    signIn,
    authenticating,
    undo,
  } = useSyncExternalStore(session.subscribe, session.snapshot);
  const [history, list] = useState<AgentChat[] | null>(null);
  const [draft, write] = useState('');
  const [excluded, exclude] = useState<string[]>([]);
  const [pics, attach] = useState<string[]>([]);
  const [badFile, warn] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const previousBusy = useRef(false);
  const agent = chat.agent;
  const approval = approvals[0];
  const project = useProjectStore((s) => s.projects[projectId]);
  const top = useHistoryStore((s) => s.histories[projectId]?.past.at(-1));
  const selection = useSelectionStore((s) => s.selectedLayerIds);
  const boardId = useSelectionStore((s) => s.activeArtboardId);
  const board =
    project?.artboards.find((b) => b.id === boardId) ?? project?.artboards[0];
  const layers = board ? flattenLayers(board.layers) : [];
  const selected = selection
    .filter((id) => !excluded.includes(id))
    .slice(0, 20);
  useEffect(() => exclude([]), [selection]);
  useEffect(() => () => session.stop(), [session]);
  useEffect(() => {
    if (visible) attention(false);
    else if (approval || signIn || (previousBusy.current && !busy))
      attention(true);
    previousBusy.current = busy;
  }, [attention, visible, approval, signIn, busy]);
  useEffect(() => () => attention(false), [attention]);
  useEffect(() => {
    if (visible && feed.current && follow.current)
      feed.current.scrollTop = feed.current.scrollHeight;
  }, [visible, chat.lines, busy, signIn, error]);
  function open(next: AgentChat) {
    session.stop();
    change(new Conversation(next));
    list(null);
    write('');
    attach([]);
    warn(false);
    follow.current = true;
  }
  async function remove(item: AgentChat) {
    if (
      !(await dialog.confirm({
        message: t('chat.deleteConfirm'),
        danger: true,
      }))
    )
      return;
    if (item.id === chat.id) open(fresh(projectId, agent));
    await agentHost.remove(item.id);
    list(await agentHost.history(projectId));
  }
  function send() {
    if (!draft.trim()) return;
    follow.current = true;
    void session.send({
      text: draft.trim(),
      ids: selected,
      boardId: board?.id,
      images: pics.map((url) => ({
        type: 'image',
        mimeType: url.slice(5, url.indexOf(';')),
        data: url.split(',')[1],
      })),
    });
    write('');
    attach([]);
    warn(false);
    input.current?.focus();
  }
  function files(items: File[]) {
    warn(false);
    for (const item of items.slice(0, 4 - pics.length)) {
      if (
        !/^image\/(png|jpeg|webp)$/.test(item.type) ||
        item.size > 4 * 1024 * 1024
      ) {
        warn(true);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () =>
        attach((prev) => [...prev, String(reader.result)].slice(0, 4));
      reader.readAsDataURL(item);
    }
  }
  const ready = busy || !!installed?.[agent];
  const action = (icon: React.ReactNode, key: string, click: () => void) => (
    <button
      type="button"
      disabled={busy && (key === 'history' || key === 'new')}
      className="agent-icon"
      title={t('chat.' + key)}
      aria-label={t('chat.' + key)}
      onClick={click}
    >
      {icon}
    </button>
  );
  return (
    <div className="agent-panel">
      <header>
        <div className="agent-picker">
          <span className={'agent-dot ' + (ready ? 'ready' : '')} />
          {names[agent]}
          <ChevronDown size={13} />
          <select
            aria-label={t('chat.agent')}
            value={agent}
            disabled={busy}
            onChange={(e) => open(fresh(projectId, e.target.value as AgentId))}
          >
            {agents.map((id) => (
              <option key={id} value={id}>
                {names[id]}
              </option>
            ))}
          </select>
        </div>
        {action(<History size={15} />, 'history', () =>
          history ? list(null) : void agentHost.history(projectId).then(list),
        )}
        {action(<Plus size={17} />, 'new', () => open(fresh(projectId, agent)))}
        {action(
          wide ? <Minimize2 size={14} /> : <Maximize2 size={14} />,
          'width',
          toggle,
        )}
      </header>
      {history ? (
        <div className="agent-feed">
          <strong>{t('chat.history')}</strong>
          {!history.length && <p className="agent-muted">{t('chat.none')}</p>}
          {history.map((item) => (
            <div key={item.id} className="flex items-center gap-2">
              <button
                className="flex-1 truncate text-left"
                onClick={() => open(item)}
              >
                {item.lines[0]?.text}
                <small className="block agent-muted">
                  {names[item.agent]} ·{' '}
                  {new Date(item.updated).toLocaleString()}
                </small>
              </button>
              {action(<Trash2 size={14} />, 'delete', () => void remove(item))}
            </div>
          ))}
          <GlassButton onClick={() => list(null)}>{t('chat.back')}</GlassButton>
        </div>
      ) : (
        <>
          <div
            className="agent-feed calqo-scroll"
            ref={feed}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 60;
            }}
          >
            {!chat.lines.length && (
              <>
                <div className="agent-welcome">
                  <Mark />
                  <h2>{t('chat.welcome')}</h2>
                  <p>{t('chat.intro', { agent: names[agent] })}</p>
                </div>
                {ready ? (
                  <div className="space-y-1.5">
                    {[Palette, Layers, Languages].map((Icon, i) => (
                      <button
                        key={i}
                        className="agent-suggestion"
                        onClick={() => {
                          write(t('chat.prompt' + i));
                          input.current?.focus();
                        }}
                      >
                        <Icon size={15} />
                        {t('chat.idea' + i)}
                        <ArrowUpRight size={13} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <Setup agent={agent} auth={false} refresh={refresh} />
                )}
                <p className="agent-muted">{t('chat.disclosure')}</p>
              </>
            )}
            {chat.lines.map((line, i) => (
              <Message key={i} line={line} />
            ))}
            {undo &&
              !busy &&
              top === undo.previous &&
              project === undo.current && (
                <div>
                  <GlassButton onClick={session.undo}>
                    <Undo2 size={13} />
                    {t('chat.undo')}
                  </GlassButton>
                </div>
              )}
            {signIn && (
              <div className="agent-card space-y-2">
                <p>{t('chat.loginHint')}</p>
                <GlassButton variant="primary" onClick={signIn}>
                  {t('chat.login')}
                </GlassButton>
              </div>
            )}
            {busy && !approval && !signIn && (
              <div
                className="flex items-center gap-2 agent-muted"
                role="status"
              >
                <LoaderCircle size={13} className="animate-spin" />
                {authenticating
                  ? t('chat.waiting')
                  : t('chat.working', { agent: names[agent] })}
              </div>
            )}
            {error === 'auth' ? (
              <Setup
                agent={agent}
                auth
                refresh={() => {
                  refresh();
                  session.stop();
                  write(
                    chat.lines.filter((l) => l.kind === 'user').at(-1)?.text ??
                      '',
                  );
                }}
              />
            ) : (
              error && (
                <p role="status" className="agent-muted">
                  {t('chat.' + error)}
                </p>
              )
            )}
            {!!chat.lines.length && !ready && installed && (
              <Setup agent={agent} auth={false} refresh={refresh} />
            )}
          </div>
          {approval && (
            <div className="agent-card mx-3 mb-2 overflow-auto max-h-[45%] space-y-2">
              <strong>
                {approval.edit ? t('chat.edit') : t('chat.permission')}
              </strong>
              <p>
                {approval.edit ? t('chat.' + approval.title) : approval.title}
              </p>
              {approval.edit ? (
                <>
                  <ul className="agent-changes">
                    {Object.entries(approval.changes).map(([op, n]) => (
                      <li key={op}>
                        <span>{t('chat.changes.' + op)}</span>
                        <b>× {n}</b>
                      </li>
                    ))}
                  </ul>
                  <details className="agent-muted">
                    <summary>{t('chat.details')}</summary>
                    <pre>{approval.detail}</pre>
                  </details>
                </>
              ) : (
                <pre>{approval.detail}</pre>
              )}
              <div className="flex flex-wrap gap-1">
                {approval.edit && (
                  <GlassButton
                    variant="primary"
                    onClick={() => approval.decide('chat')}
                  >
                    {t('chat.grant')}
                  </GlassButton>
                )}
                {approval.allow && (
                  <GlassButton onClick={() => approval.decide('once')}>
                    {t('chat.once')}
                  </GlassButton>
                )}
                <GlassButton onClick={() => approval.decide('deny')}>
                  {t('chat.deny')}
                </GlassButton>
              </div>
            </div>
          )}
          {ready && (
            <div
              className="agent-composer"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (images !== false) files([...e.dataTransfer.files]);
              }}
            >
              {queue.map((q, i) => (
                <div className="truncate agent-muted" key={i}>
                  {t('chat.queued')} · {q.text}
                </div>
              ))}
              {badFile && <p className="agent-muted">{t('chat.file')}</p>}
              <div className="agent-chips">
                {selected.map((id) => (
                  <button key={id} onClick={() => exclude([...excluded, id])}>
                    <Layers size={11} />
                    <span className="truncate">
                      {layers.find((l) => l.id === id)?.name ?? id}
                    </span>
                    <X size={11} />
                  </button>
                ))}
                {pics.map((url, i) => (
                  <button
                    key={i}
                    aria-label={t('chat.remove')}
                    onClick={() => attach(pics.filter((_, j) => i !== j))}
                  >
                    <img alt="" src={url} />
                    <X size={11} />
                  </button>
                ))}
              </div>
              <textarea
                ref={input}
                rows={3}
                value={draft}
                placeholder={t(busy ? 'chat.follow' : 'chat.placeholder', {
                  agent: names[agent],
                })}
                onChange={(e) => write(e.target.value)}
                onPaste={(e) => {
                  if (e.clipboardData.files.length && images !== false) {
                    e.preventDefault();
                    files([...e.clipboardData.files]);
                  }
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <footer>
                <input
                  type="file"
                  hidden
                  ref={file}
                  multiple
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    files([...(e.target.files ?? [])]);
                    e.target.value = '';
                  }}
                />
                {images !== false &&
                  pics.length < 4 &&
                  action(<ImagePlus size={16} />, 'attach', () =>
                    file.current?.click(),
                  )}
                <button
                  className="agent-mode"
                  disabled={!granted}
                  title={t(granted ? 'chat.revoke' : 'chat.ask')}
                  onClick={session.revoke}
                >
                  <ShieldCheck size={14} />
                  {t(granted ? 'chat.revoke' : 'chat.ask')}
                </button>
                <div className="flex-1" />
                {busy && (
                  <button
                    className="agent-round stop"
                    aria-label={t('chat.stop')}
                    onClick={() => session.stop('stopped')}
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                )}
                {(!busy || draft.trim()) && (
                  <button
                    className="agent-round"
                    disabled={!draft.trim()}
                    aria-label={t('chat.send')}
                    onClick={send}
                  >
                    <ArrowUp size={17} />
                  </button>
                )}
              </footer>
              {options.map(
                (o) =>
                  o.type === 'select' &&
                  o.options.length > 0 &&
                  ['model', 'thought_level'].includes(o.category ?? '') && (
                    <select
                      className="agent-model"
                      key={o.id}
                      aria-label={o.name}
                      disabled={busy}
                      value={o.currentValue}
                      onChange={(e) =>
                        void session.configure(o.id, e.target.value)
                      }
                    >
                      {o.options
                        .flatMap((v) => ('options' in v ? v.options : [v]))
                        .map((v) => (
                          <option key={v.value} value={v.value}>
                            {v.name}
                          </option>
                        ))}
                    </select>
                  ),
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
