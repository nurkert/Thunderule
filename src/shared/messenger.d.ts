/**
 * The slice of Thunderbird's WebExtension API (manifest v3) that Thunderule
 * uses. Hand-written on purpose: it documents the add-on's real API surface
 * and keeps type checking independent of third-party typings.
 */
import type { ThunderuleApi } from './model';

declare global {
  interface MailFolder {
    id: string;
    accountId: string;
    path: string;
    name: string;
    specialUse?: string[];
    isRoot?: boolean;
    isVirtual?: boolean;
    subFolders?: MailFolder[];
  }

  interface MailIdentity {
    id: string;
    email: string;
    name: string;
  }

  interface MailAccount {
    id: string;
    name: string;
    type: string;
    rootFolder?: MailFolder;
    identities: MailIdentity[];
  }

  interface MessageHeader {
    id: number;
    date: Date;
    author: string;
    recipients: string[];
    ccList: string[];
    bccList: string[];
    subject: string;
    read: boolean;
    flagged: boolean;
    junk: boolean;
    size: number;
    tags: string[];
    headerMessageId: string;
    folder?: MailFolder;
  }

  interface MessageList {
    id: string | null;
    messages: MessageHeader[];
  }

  interface MessagePart {
    headers?: Record<string, string[]>;
    parts?: MessagePart[];
    contentType?: string;
  }

  interface MessageTag {
    key: string;
    tag: string;
    color: string;
    ordinal: string;
  }

  interface ExtTab {
    id: number;
    windowId: number;
    url?: string;
    active: boolean;
  }

  interface ExtEvent<T extends (...args: never[]) => unknown> {
    addListener(listener: T): void;
    removeListener(listener: T): void;
  }

  interface StorageArea {
    get(
      keys?: string | string[] | Record<string, unknown> | null
    ): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(keys: string | string[]): Promise<void>;
  }

  interface MenuClickInfo {
    menuItemId: string | number;
    selectedMessages?: MessageList;
    displayedFolder?: MailFolder;
  }

  const messenger: {
    thunderule: ThunderuleApi;
    accounts: {
      list(includeSubFolders?: boolean): Promise<MailAccount[]>;
      get(accountId: string, includeSubFolders?: boolean): Promise<MailAccount | null>;
    };
    folders: {
      get(folderId: string, includeSubFolders?: boolean): Promise<MailFolder>;
      getSubFolders(folderId: string, includeSubFolders?: boolean): Promise<MailFolder[]>;
      create(folderId: string, childName: string): Promise<MailFolder>;
      query(queryInfo?: Record<string, unknown>): Promise<MailFolder[]>;
    };
    messages: {
      list(folderId: string): Promise<MessageList>;
      continueList(listId: string): Promise<MessageList>;
      abortList(listId: string): Promise<void>;
      get(messageId: number): Promise<MessageHeader>;
      getFull(messageId: number, options?: { decodeHeaders?: boolean }): Promise<MessagePart>;
      import(
        file: File,
        folderId: string,
        properties?: Record<string, unknown>
      ): Promise<MessageHeader>;
      tags: { list(): Promise<MessageTag[]> };
    };
    mailTabs: {
      getSelectedMessages(tabId?: number): Promise<MessageList>;
    };
    messageDisplay: {
      open(properties: {
        messageId: number;
        location?: 'tab' | 'window';
        active?: boolean;
      }): Promise<ExtTab>;
    };
    menus: {
      create(properties: {
        id: string;
        title: string;
        contexts: string[];
        icons?: Record<string, string>;
      }): void;
      removeAll(): Promise<void>;
      onClicked: ExtEvent<(info: MenuClickInfo, tab?: ExtTab) => void>;
    };
    tabs: {
      create(properties: { url: string; active?: boolean }): Promise<ExtTab>;
      query(queryInfo: { url?: string | string[] }): Promise<ExtTab[]>;
      update(tabId: number, properties: { active?: boolean; url?: string }): Promise<ExtTab>;
      getCurrent(): Promise<ExtTab | undefined>;
    };
    windows: {
      update(windowId: number, properties: { focused?: boolean }): Promise<unknown>;
    };
    action: {
      onClicked: ExtEvent<(tab: ExtTab) => void>;
    };
    commands: {
      onCommand: ExtEvent<(command: string, tab?: ExtTab) => void>;
    };
    alarms: {
      create(name: string, info: { periodInMinutes?: number; delayInMinutes?: number }): void;
      onAlarm: ExtEvent<(alarm: { name: string }) => void>;
    };
    storage: {
      local: StorageArea;
      session: StorageArea;
      managed: StorageArea;
      onChanged: ExtEvent<
        (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void
      >;
    };
    runtime: {
      getURL(path: string): string;
      getManifest(): { version: string; name: string };
      onInstalled: ExtEvent<(details: { reason: string }) => void>;
      onStartup: ExtEvent<() => void>;
      onMessage: ExtEvent<(message: unknown) => void | Promise<unknown>>;
      sendMessage(message: unknown): Promise<unknown>;
    };
    i18n: {
      getMessage(name: string, substitutions?: string | string[]): string;
      getUILanguage(): string;
    };
  };

  const __VERSION__: string;
}

export {};
