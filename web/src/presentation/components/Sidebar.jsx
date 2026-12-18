/**
 * @fileoverview Studio navigation sidebar switching the top-level application functions.
 */

import React from 'react';
import { WORKSPACE_GROUPS, WORKSPACES } from '../workspaceRegistry.js';
import { Icon } from './Icon.jsx';

export const DEFAULT_WORKSPACES = WORKSPACES;

/**
 * Renders one top-level function switcher button inside the Studio navigation rail.
 * @param {{ item: { id: string, label: string, icon: string }, isActive: boolean, badgeCount?: number, onSelect: (id: string) => void }} props - Nav item props.
 * @returns {React.ReactElement} Workspace nav button.
 */
function WorkspaceNavButton({ item, isActive, badgeCount = 0, onSelect }) {
  return (
    <button
      type="button"
      id={`nav-${item.id}`}
      className="button sidebar-item workspace-nav"
      aria-current={isActive ? 'page' : undefined}
      onClick={() => onSelect(item.id)}
    >
      <Icon name={item.icon} />
      <span>{item.label}</span>
      {badgeCount > 0 && (
        <span className="nav-badge" aria-label={`${badgeCount} pending or interrupted`}>
          {badgeCount}
        </span>
      )}
    </button>
  );
}

/**
 * Renders the navigation sidebar for switching top-level Studio functions.
 * Inputs: `{ activeWorkspace, workspaces, onSelectWorkspace, onFocusScript, jobsBadgeCount }`.
 * Outputs: `<aside className="studio-sidebar">` element.
 * Side effects: triggers workspace switch callbacks on click.
 * Failure modes: none.
 * @param {object} props - Sidebar props.
 * @returns {React.ReactElement} Sidebar element.
 */
export function Sidebar({
  activeWorkspace = 'tts',
  workspaces = DEFAULT_WORKSPACES,
  onSelectWorkspace,
  onFocusScript,
  jobsBadgeCount = 0,
  modal = false,
  collapsed = false,
  onClose,
}) {
  const handleSelect = id => {
    onSelectWorkspace?.(id);
    if (id === 'tts') onFocusScript?.();
  };
  return (
    <aside
      id="studio-sidebar"
      inert={collapsed}
      role={modal ? 'dialog' : undefined}
      aria-modal={modal || undefined}
      className="studio-sidebar"
      aria-label="Voice Studio"
      onKeyDown={event => {
        if (event.key === 'Escape') onClose?.();
        if (!modal || event.key !== 'Tab') return;
        const buttons = event.currentTarget.querySelectorAll('button:not(:disabled)');
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}
    >
      <header className="studio-navigation-header">
        <div className="brand">
          <span className="brand-mark"><Icon name="waveform" /></span>
          <span className="brand-label">Voice Studio</span>
          <button type="button" className="button sidebar-close" aria-label="Close sidebar" title="Close sidebar" onClick={onClose}><Icon name="xmark" /></button>
        </div>
      </header>
      <nav className="studio-nav" aria-label="Workspace">
        {WORKSPACE_GROUPS.map(group => {
          const items = workspaces.filter(item => item.group === group.id);
          if (items.length === 0) return null;
          return (
            <div className="studio-nav-group" key={group.id} role="group" aria-label={group.label}>
              <span className="studio-nav-group-label" aria-hidden="true">{group.label}</span>
              {items.map(item => (
                <WorkspaceNavButton
                  key={item.id}
                  item={item}
                  isActive={activeWorkspace === item.id}
                  badgeCount={item.id === 'jobs' ? jobsBadgeCount : 0}
                  onSelect={handleSelect}
                />
              ))}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
