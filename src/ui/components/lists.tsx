/**
 * List building blocks: a virtualised list for tens of thousands of rows,
 * the compact message row used by previews, and the folder picker.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FolderRef, PreviewMessage } from '../../shared/model';
import { formatListDate, t } from '../i18n';
import { createFolder, reportError } from '../state/actions';
import { accountById, accounts, findFolder } from '../state/store';
import type { FlatFolder } from '../state/store';
import { Icon } from './Icon';
import { Popover } from './basics';

// ---------------------------------------------------------------------------
// Virtual list
// ---------------------------------------------------------------------------

interface VirtualListProps<T> {
  items: T[];
  rowHeight: number;
  renderRow: (item: T, index: number) => ComponentChildren;
  /** Kept in view when it changes. */
  activeIndex?: number;
  overscan?: number;
  class?: string;
  label: string;
  /**
   * Rows can be selected with the keyboard. The list is then a listbox whose
   * active row is announced through its id, `${id}-${index}`.
   */
  selectable?: boolean;
  id?: string;
  onKeyDown?: (event: KeyboardEvent) => void;
  footer?: ComponentChildren;
}

/** Renders only the rows near the viewport; every row has the same height. */
export function VirtualList<T>(props: VirtualListProps<T>): JSX.Element {
  const { items, rowHeight, overscan = 12 } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    setHeight(element.clientHeight);
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = ref.current;
    const index = props.activeIndex;
    if (!element || index == null || index < 0) {
      return;
    }
    const top = index * rowHeight;
    if (top < element.scrollTop) {
      element.scrollTop = top;
    } else if (top + rowHeight > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + rowHeight - element.clientHeight;
    }
  }, [props.activeIndex, rowHeight]);

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(items.length, Math.ceil((scrollTop + height) / rowHeight) + overscan);
  const rows: ComponentChildren[] = [];
  for (let index = first; index < last; index++) {
    rows.push(props.renderRow(items[index]!, index));
  }

  return (
    <div
      ref={ref}
      class={`vlist ${props.class ?? ''}`}
      tabIndex={0}
      role={props.selectable ? 'listbox' : 'list'}
      aria-label={props.label}
      aria-multiselectable={props.selectable ? 'true' : undefined}
      aria-activedescendant={
        props.selectable && props.id && props.activeIndex != null && props.activeIndex >= 0
          ? `${props.id}-${props.activeIndex}`
          : undefined
      }
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onKeyDown={props.onKeyDown}
    >
      <div class="vlist__space" style={{ height: `${items.length * rowHeight}px` }}>
        <div class="vlist__window" style={{ transform: `translateY(${first * rowHeight}px)` }}>
          {rows}
        </div>
      </div>
      {props.footer}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Message row
// ---------------------------------------------------------------------------

/** Splits "Name <address>" for display; the name wins when there is one. */
export function authorParts(author: string): { name: string; address: string } {
  const match = /^\s*"?([^"<]*)"?\s*<([^<>]+)>\s*$/.exec(author);
  if (!match) {
    return { name: '', address: author.trim() };
  }
  return { name: match[1]!.trim(), address: match[2]!.trim() };
}

/** Wraps the parts of `text` that contain one of the needles in <mark>. */
export function Highlight({ text, needles }: { text: string; needles: string[] }): JSX.Element {
  const wanted = needles
    .filter((needle) => needle.length > 1)
    .map((needle) => needle.toLowerCase());
  if (!wanted.length) {
    return <>{text}</>;
  }
  const lower = text.toLowerCase();
  const parts: ComponentChildren[] = [];
  let at = 0;
  while (at < text.length) {
    let next = -1;
    let length = 0;
    for (const needle of wanted) {
      const found = lower.indexOf(needle, at);
      if (found >= 0 && (next < 0 || found < next)) {
        next = found;
        length = needle.length;
      }
    }
    if (next < 0) {
      break;
    }
    if (next > at) {
      parts.push(text.slice(at, next));
    }
    parts.push(<mark key={next}>{text.slice(next, next + length)}</mark>);
    at = next + length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

export function MessageRow(props: {
  message: Pick<PreviewMessage, 'author' | 'subject' | 'date' | 'read'> & {
    watched?: boolean;
    folder?: { name: string };
  };
  showFolder?: boolean;
  /** Text fragments of the rule to highlight in sender and subject. */
  needles?: { author: string[]; subject: string[] };
  onOpen?: () => void;
}): JSX.Element {
  const { message } = props;
  const { name, address } = authorParts(message.author);
  return (
    <div
      class={`msg${message.read ? '' : ' msg--unread'}${message.watched ? ' msg--watched' : ''}`}
      onDblClick={props.onOpen}
    >
      <span class="msg__dot" aria-hidden="true" />
      {!message.read && <span class="sr-only">{t('unread')}</span>}
      <span class="msg__from" title={message.author}>
        {message.watched && <Icon name="shield" size={12} label={t('protectedSender')} />}
        <Highlight text={name || address} needles={props.needles?.author ?? []} />
      </span>
      <span class="msg__subject" title={message.subject}>
        <Highlight
          text={message.subject || t('noSubject')}
          needles={props.needles?.subject ?? []}
        />
      </span>
      {props.showFolder && <span class="msg__folder">{message.folder?.name}</span>}
      <span class="msg__date">{formatListDate(message.date)}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Folder picker
// ---------------------------------------------------------------------------

function refOf(folder: FlatFolder): FolderRef {
  return { accountId: folder.accountId, path: folder.path, name: folder.name };
}

interface FolderSelectProps {
  value: FolderRef | null;
  onChange: (folder: FolderRef) => void;
  /** Account whose folders are listed first and where new folders are created. */
  accountId: string;
  /** Offer only this account's folders. */
  onlyAccount?: boolean;
  allowCreate?: boolean;
  /** Name offered for a new folder before the user types anything. */
  suggestion?: string;
  placeholder?: string;
  invalid?: boolean;
  label: string;
  id?: string;
}

export function FolderSelect(props: FolderSelectProps): JSX.Element {
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const pickerId = useId();

  const groups = useMemo(() => {
    const all = accounts.value.filter((account) =>
      props.onlyAccount ? account.id === props.accountId : account.folders.length > 0
    );
    // The rule's own account comes first.
    all.sort((a, b) => Number(b.id === props.accountId) - Number(a.id === props.accountId));
    const needle = query.trim().toLowerCase();
    return all
      .map((account) => ({
        account,
        folders: account.folders.filter(
          (folder) => !needle || folder.path.toLowerCase().includes(needle)
        ),
      }))
      .filter((group) => group.folders.length);
  }, [accounts.value, props.accountId, props.onlyAccount, query]);

  const flat = groups.flatMap((group) => group.folders);
  // "Kunden/Neu" creates nested folders; slashes at the ends mean nothing.
  const createName = (query.trim() || props.suggestion || '')
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join('/');
  const exact = flat.some(
    (folder) =>
      folder.accountId === props.accountId &&
      (folder.path.toLowerCase() === `/${createName.toLowerCase()}` ||
        (!createName.includes('/') && folder.name.toLowerCase() === createName.toLowerCase()))
  );
  const canCreate = !!props.allowCreate && !!createName && !exact;
  // A new folder can also go below the folder that is currently chosen.
  const chosen = props.value ? findFolder(props.value) : undefined;
  const parent = canCreate && chosen && chosen.accountId === props.accountId ? chosen : undefined;
  const creates: (FlatFolder | undefined)[] = canCreate
    ? parent
      ? [undefined, parent]
      : [undefined]
    : [];
  const optionCount = flat.length + creates.length;

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      input.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      document.getElementById(`${pickerId}-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, active, pickerId]);

  const choose = (folder: FolderRef): void => {
    props.onChange(folder);
    setOpen(false);
    button.current?.focus();
  };

  const create = async (below?: FlatFolder): Promise<void> => {
    if (creating) {
      return;
    }
    setCreating(true);
    try {
      choose(refOf(await createFolder(props.accountId, createName, below)));
    } catch (error) {
      reportError(error);
    } finally {
      setCreating(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + optionCount) % Math.max(1, optionCount));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const folder = flat[active];
      if (folder) {
        choose(refOf(folder));
      } else if (active - flat.length < creates.length && active >= flat.length) {
        void create(creates[active - flat.length]);
      }
    }
  };

  const current = props.value;
  const known = current ? findFolder(current) : undefined;
  const missing = !!current && (current.missing || !known);
  const accountName =
    current && current.accountId !== props.accountId ? accountById(current.accountId)?.name : '';

  return (
    <>
      <button
        ref={button}
        id={props.id}
        type="button"
        class={`field folder-select${props.invalid || missing ? ' is-invalid' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${props.label}: ${
          current ? current.name || current.path : (props.placeholder ?? t('chooseFolder'))
        }${missing ? ` (${t('folderMissingShort')})` : ''}`}
        onClick={() => setOpen(!open)}
      >
        <Icon name={missing ? 'warning' : 'folder'} />
        <span class="folder-select__name">
          {current ? current.name || current.path : (props.placeholder ?? t('chooseFolder'))}
          {missing && current ? ` (${t('folderMissingShort')})` : ''}
        </span>
        {accountName && <span class="folder-select__account">{accountName}</span>}
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <Popover anchor={button.current} onClose={() => setOpen(false)} width={320} class="picker">
          <div class="picker__search">
            <Icon name="search" />
            <input
              ref={input}
              type="text"
              value={query}
              placeholder={t('searchFolders')}
              aria-label={t('searchFolders')}
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              aria-controls={`${pickerId}-list`}
              aria-activedescendant={optionCount ? `${pickerId}-opt-${active}` : undefined}
              onInput={(event) => {
                setQuery(event.currentTarget.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
            />
          </div>
          <div id={`${pickerId}-list`} class="picker__list" role="listbox" aria-label={props.label}>
            {groups.map((group) => (
              <div key={group.account.id} role="group" aria-label={group.account.name}>
                {groups.length > 1 && <div class="picker__group">{group.account.name}</div>}
                {group.folders.map((folder) => {
                  const index = flat.indexOf(folder);
                  return (
                    <button
                      key={folder.id}
                      id={`${pickerId}-opt-${index}`}
                      tabIndex={-1}
                      type="button"
                      role="option"
                      aria-selected={
                        current?.accountId === folder.accountId && current.path === folder.path
                      }
                      class={`picker__item${index === active ? ' is-active' : ''}`}
                      style={{ paddingInlineStart: `${12 + (query ? 0 : folder.depth * 14)}px` }}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(refOf(folder))}
                    >
                      <Icon name="folder" size={14} />
                      <span>{query ? folder.path.replace(/^\//, '') : folder.name}</span>
                    </button>
                  );
                })}
              </div>
            ))}
            {!flat.length && !canCreate && <div class="picker__empty">{t('noFolderFound')}</div>}
            {creates.map((below, offset) => (
              <button
                key={below?.id ?? 'root'}
                id={`${pickerId}-opt-${flat.length + offset}`}
                tabIndex={-1}
                type="button"
                role="option"
                aria-selected="false"
                class={`picker__item picker__item--create${active === flat.length + offset ? ' is-active' : ''}`}
                disabled={creating}
                onMouseEnter={() => setActive(flat.length + offset)}
                onClick={() => void create(below)}
              >
                <Icon name="plus" size={14} />
                <span>
                  {below
                    ? t('createSubfolder', { name: createName, parent: below.name })
                    : t('createFolder', { name: createName })}
                </span>
              </button>
            ))}
          </div>
          {props.allowCreate && <p class="picker__hint">{t('createFolderHint')}</p>}
        </Popover>
      )}
    </>
  );
}
