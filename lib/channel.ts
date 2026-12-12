import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { FRAME_SIZE } from "./secure/frame";

const BASE64_SIZE = (FRAME_SIZE / 3) * 4;

export function connect(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("SUPABASE KEYS NOT SET (.env.local)");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export interface Channel {
  send: (frame: Uint8Array) => void;
  close: () => void;
}

interface Options {
  name: string;
  event: string;
  onFrame?: (frame: Uint8Array) => void;
  /** 再接続のたびにも呼ばれる */
  onConnected: (connected: boolean) => void;
}

export function joinChannel(client: SupabaseClient, { name, event, onFrame, onConnected }: Options): Channel {
  let closed = false;
  const channel = client.channel(name, { config: { broadcast: { self: false } } });
  channel
    .on("broadcast", { event }, ({ payload }) => {
      const frame = decode(payload?.d);
      if (frame && !closed) onFrame?.(frame);
    })
    .subscribe((status) => {
      if (!closed) onConnected(status === "SUBSCRIBED");
    });

  return {
    send: (frame) => void channel.send({ type: "broadcast", event, payload: { d: encode(frame) } }),
    close: () => {
      closed = true;
      void client.removeAllChannels();
    },
  };
}

const encode = (frame: Uint8Array) => btoa(String.fromCharCode(...frame));

function decode(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length !== BASE64_SIZE) return null;
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
