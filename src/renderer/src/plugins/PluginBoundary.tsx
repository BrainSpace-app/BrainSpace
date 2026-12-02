import { Component, createElement, type ComponentType, type ErrorInfo, type ReactNode } from 'react'
import styles from '../css/PluginSlots.module.css'
import { pluginName, reportPartError } from './report'

interface Props {
  pluginId: string
  /** What shows in place of a part that threw: a small box saying so, or nothing (an icon, a button). */
  fallback?: 'box' | 'none'
  /** Called when the part threw, e.g. to show something else in its place. */
  onFail?: () => void
  children: ReactNode
}

/** Keeps one plug-in part's error from taking down the window: the part is left out and the error reported. */
export class PluginBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: unknown, _info: ErrorInfo): void {
    reportPartError(this.props.pluginId, error)
    this.props.onFail?.()
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    if (this.props.fallback === 'none') return null
    return (
      <div className={styles.failed} role="status">
        {pluginName(this.props.pluginId)} failed
      </div>
    )
  }
}

/** Shows what a plug-in's `render` function makes, as a component of its own, so its hooks work. */
export function PluginView<P extends object>({
  pluginId,
  render,
  props,
  fallback = 'box',
  onFail
}: {
  pluginId: string
  render: (props: P) => ReactNode
  props: P
  fallback?: 'box' | 'none'
  onFail?: () => void
}) {
  return <PluginBoundary pluginId={pluginId} fallback={fallback} onFail={onFail}>{createElement(render as ComponentType<P>, props)}</PluginBoundary>
}

/** An icon (or other small node) a plug-in gave, which must not break its surroundings. */
export const PluginNode = ({ pluginId, node }: { pluginId: string; node: ReactNode }) =>
  node ? <PluginBoundary pluginId={pluginId} fallback="none">{node}</PluginBoundary> : null
