"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";

const W = 1920;
const H = 1080;

/** 画面を 1920×1080 に固定し、ウィンドウの大きさに合わせて拡大・縮小する(余白は黒) */
export default function Stage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / W, window.innerHeight / H));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  return (
    <div className="stage-outer">
      <div className="stage" style={{ width: W, height: H, transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
