/** いま実際に流れている暗号文を、乱数放送のような数字で見せる。会話がなくても 1 秒ごとに変わる */
export default function OnAir({ tx, rx }: { tx: string | null; rx: string | null }) {
  const silence = "----- ----- ----- ----- -----";
  return (
    <div className="on-air">
      <span>
        <span className="dim">TX </span>
        {tx ?? silence}
      </span>
      <span>
        <span className="dim">RX </span>
        {rx ?? silence}
      </span>
    </div>
  );
}
