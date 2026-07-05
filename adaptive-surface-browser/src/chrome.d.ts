declare namespace chrome {
  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      title?: string;
      active?: boolean;
      windowId?: number;
    }
  }

  namespace action {
    interface OnClickedEvent {
      addListener(callback: (tab: tabs.Tab) => void): void;
    }

    const onClicked: OnClickedEvent;

    function setBadgeText(details: { text: string; tabId?: number }): Promise<void>;

    function setBadgeBackgroundColor(details: {
      color: string | [number, number, number, number];
      tabId?: number;
    }): Promise<void>;
  }

  namespace scripting {
    interface InjectionTarget {
      tabId: number;
      allFrames?: boolean;
      frameIds?: number[];
      documentIds?: string[];
    }

    interface InjectionResult<Result = unknown> {
      frameId: number;
      result?: Result;
      documentId?: string;
    }

    function executeScript<Args extends unknown[], Result>(injection: {
      target: InjectionTarget;
      func: (...args: Args) => Result;
      args?: Args;
      world?: "ISOLATED" | "MAIN";
      injectImmediately?: boolean;
    }): Promise<Array<InjectionResult<Result>>>;
  }

  namespace permissions {
    interface Permissions {
      permissions?: string[];
      origins?: string[];
    }

    function contains(permissions: Permissions): Promise<boolean>;

    function request(permissions: Permissions): Promise<boolean>;

    function remove(permissions: Permissions): Promise<boolean>;
  }

  namespace history {
    interface HistoryItem {
      id: string;
      url?: string;
      title?: string;
      lastVisitTime?: number;
      visitCount?: number;
      typedCount?: number;
    }

    interface HistoryQuery {
      text: string;
      startTime?: number;
      endTime?: number;
      maxResults?: number;
    }

    function search(query: HistoryQuery): Promise<HistoryItem[]>;
  }

  namespace bookmarks {
    interface BookmarkTreeNode {
      id: string;
      parentId?: string;
      index?: number;
      url?: string;
      title: string;
      dateAdded?: number;
      dateGroupModified?: number;
      children?: BookmarkTreeNode[];
      type?: "bookmark" | "folder" | "separator";
    }

    function getTree(): Promise<BookmarkTreeNode[]>;
  }

  namespace runtime {
    interface OnInstalledEvent {
      addListener(callback: () => void): void;
    }

    interface Port {
      name: string;
      postMessage(message: unknown): void;
      disconnect(): void;
    }

    const onInstalled: OnInstalledEvent;

    function sendNativeMessage(hostName: string, message: unknown): Promise<unknown>;

    function connectNative(hostName: string): Port;

    function openOptionsPage(): Promise<void>;
  }

  namespace storage {
    interface StorageArea {
      get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    }

    const local: StorageArea;
  }
}
