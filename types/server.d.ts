// What the server adds to objects that come from libraries. Read only by the type checker.

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. */
      user?: any;
      sessionId?: string;
      requestId?: string;
      /** A live channel, or else the record of a finished or scheduled match. */
      match?: any;
      record?: any;
    }
  }
}

declare module 'ws' {
  interface WebSocket {
    alive?: boolean;
    /** The newest ball sent, so none is sent twice. */
    lastSeq?: number;
    /** Asked with v=2: takes snapshots and batched chat. */
    batches?: boolean;
    /** Since when more has been queued than it should. */
    slowSince?: number | null;
  }
}

export {};
