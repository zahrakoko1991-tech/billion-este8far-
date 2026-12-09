import React from 'react'

export function DecisionBadge({ decision, size = 'md', confidence }) {
  const getBadgeStyle = () => {
    switch (decision) {
      case 'BUY':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 shadow-emerald-500/10'
      case 'SELL':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/40 shadow-rose-500/10'
      case 'HOLD':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/40 shadow-amber-500/10'
      case 'WAIT':
      default:
        return 'bg-slate-700/30 text-slate-400 border-slate-600/40 shadow-none'
    }
  }

  const getLabelAr = () => {
    switch (decision) {
      case 'BUY': return 'شراء (BUY)'
      case 'SELL': return 'خروج (SELL)'
      case 'HOLD': return 'احتفاظ (HOLD)'
      case 'WAIT':
      default:
        return 'انتظار (WAIT)'
    }
  }

  const getDotColor = () => {
    switch (decision) {
      case 'BUY': return 'bg-emerald-400 animate-pulse'
      case 'SELL': return 'bg-rose-400 animate-pulse'
      case 'HOLD': return 'bg-amber-400'
      case 'WAIT':
      default:
        return 'bg-slate-500'
    }
  }

  const sizeClasses = size === 'lg'
    ? 'px-4 py-1.5 text-base font-bold'
    : size === 'sm'
    ? 'px-2 py-0.5 text-xs font-semibold'
    : 'px-3 py-1 text-sm font-semibold'

  return (
    <span className={`inline-flex items-center gap-2 rounded-full border shadow-sm ${sizeClasses} ${getBadgeStyle()}`}>
      <span className={`w-2 h-2 rounded-full ${getDotColor()}`} />
      <span>{getLabelAr()}</span>
      {confidence !== undefined && (
        <span className="text-[11px] opacity-75 font-mono">({confidence}%)</span>
      )}
    </span>
  )
}
