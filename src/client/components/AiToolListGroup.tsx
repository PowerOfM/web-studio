import {
  RiArrowDownSLine,
  RiArrowUpSLine,
  RiCheckLine,
  RiCloseLine,
} from "@remixicon/react";
import { useState } from "react";
import { AgentAction, ChatTurnEntryRole } from "../lib/ai-agent";

interface IProps {
  role: ChatTurnEntryRole;
  actions: AgentAction[];
  running?: boolean;
}

export function AiToolListGroup({ role, actions, running }: IProps) {
  const [collapsed, setCollapsed] = useState(true);

  const lastAction = actions[actions.length - 1];

  return (
    <div
      onClick={() => setCollapsed((prev) => !prev)}
      className={`chat-${role} tool-list`}
    >
      <button type="button" className="toggle-header">
        {running ? (
          <div className="chat-running">
            Inspecting files &amp; applying changes...
          </div>
        ) : (
          `${actions.length} action${actions.length !== 1 ? "s" : ""} performed`
        )}
        {collapsed ? <RiArrowDownSLine /> : <RiArrowUpSLine />}
      </button>
      {!collapsed && (
        <div className="tool-chip-list">
          {actions.map((action, j) => (
            <span
              key={j}
              className={`tool-chip ${action.ok ? "tool-ok" : "tool-err"}`}
            >
              {action.ok ? <RiCheckLine /> : <RiCloseLine />} {action.summary}
            </span>
          ))}
        </div>
      )}
      {collapsed && running && lastAction ? (
        <div className="tool-chip-list">
          <span
            className={`tool-chip ${lastAction.ok ? "tool-ok" : "tool-err"}`}
          >
            {lastAction.ok ? <RiCheckLine /> : <RiCloseLine />}{" "}
            {lastAction.summary}
          </span>
        </div>
      ) : null}
    </div>
  );
}
