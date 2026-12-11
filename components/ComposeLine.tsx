interface Props {
  prompt: string;
  draft: string;
  locked: boolean;
  hint: string;
}

export default function ComposeLine({ prompt, draft, locked, hint }: Props) {
  return (
    <div className="compose">
      <span className="dim">{prompt}&gt;</span>
      <span className="compose-text">
        {draft}
        {/* 入力できないときもカーソルの場所を残して、枠の高さが変わらないようにする */}
        <span className={locked ? "cursor-hidden" : "cursor blink"}>_</span>
      </span>
      <span className="compose-hint dim">{hint}</span>
    </div>
  );
}
