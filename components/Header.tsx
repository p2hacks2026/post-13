"use client";

import { useEffect, useState } from "react";
import { CHANNEL, FREQUENCY, HEADER_TITLE } from "@/lib/config";
import { hhmmss } from "@/lib/cipher";

export default function Header({ imeWarn }: { imeWarn: boolean }) {
  const [clock, setClock] = useState("--:--:--");
  useEffect(() => {
    const tick = () => setClock(hhmmss());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="term-header">
      <span>{HEADER_TITLE}</span>
      {imeWarn && <span className="ime-warn">IME ON — SWITCH TO DIRECT INPUT</span>}
      <span className="term-header-right">
        <span>{CHANNEL}</span>
        <span>{FREQUENCY}</span>
        <span>{clock}</span>
      </span>
    </div>
  );
}
