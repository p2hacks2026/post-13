export interface AgentCardProps {
  label: string;
  code: string;
  active: boolean;
  status: string;
  foot: string;
}

export default function AgentCard({ label, code, active, status, foot }: AgentCardProps) {
  return (
    <div className={`agent ${active ? "agent-active" : ""}`}>
      <span className="agent-label">{label}</span>
      <span className="agent-code">{code}</span>
      <span>{status}</span>
      <span className="agent-foot">{foot}</span>
    </div>
  );
}
