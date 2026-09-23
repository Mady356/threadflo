/* @ds-bundle: {"format":4,"namespace":"SatvaseekrDesignSystem_019e1a","components":[{"name":"Alert","sourcePath":"components/Alert/Alert.jsx"},{"name":"Button","sourcePath":"components/Button/Button.jsx"},{"name":"FilterChip","sourcePath":"components/FilterChip/FilterChip.jsx"},{"name":"KPITile","sourcePath":"components/KPITile/KPITile.jsx"},{"name":"StatusBadge","sourcePath":"components/StatusBadge/StatusBadge.jsx"}],"sourceHashes":{"components/Alert/Alert.jsx":"7d657f59b220","components/Button/Button.jsx":"06007a1e1e1e","components/FilterChip/FilterChip.jsx":"dfac4f9bffd5","components/KPITile/KPITile.jsx":"60ab250599c3","components/StatusBadge/StatusBadge.jsx":"17bb04a42c64"},"inlinedExternals":[],"unexposedExports":[]} */

(() => {

const __ds_ns = (window.SatvaseekrDesignSystem_019e1a = window.SatvaseekrDesignSystem_019e1a || {});

const __ds_scope = {};

(__ds_ns.__errors = __ds_ns.__errors || []);

// components/Alert/Alert.jsx
try { (() => {
const ALERT_TONES = {
  urgent: {
    bg: '#F4E1E1',
    border: '#A84444',
    accent: '#7A2D2D',
    icon: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01'
  },
  neutral: {
    bg: '#FBFBF9',
    border: '#DDD9CC',
    accent: '#5C6F95',
    icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01'
  }
};
function Alert({
  tone = 'neutral',
  title,
  description,
  actions = []
}) {
  const t = ALERT_TONES[tone] || ALERT_TONES.neutral;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 12,
      alignItems: 'flex-start',
      padding: '14px 16px',
      minHeight: 88,
      boxSizing: 'border-box',
      borderRadius: 12,
      background: t.bg,
      border: `1px solid ${t.border}`,
      fontFamily: 'var(--font-body)'
    }
  }, /*#__PURE__*/React.createElement("svg", {
    width: "18",
    height: "18",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: t.accent,
    strokeWidth: "2",
    strokeLinecap: "round",
    strokeLinejoin: "round",
    style: {
      flexShrink: 0,
      marginTop: 1
    }
  }, /*#__PURE__*/React.createElement("path", {
    d: t.icon
  })), /*#__PURE__*/React.createElement("div", {
    style: {
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
      gap: 4
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 14,
      fontWeight: 600,
      color: 'var(--fg-strong)',
      lineHeight: 1.35
    }
  }, title), description && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 500,
      color: 'var(--fg-muted)',
      lineHeight: 1.45
    }
  }, description), actions.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: {
      display: 'flex',
      gap: 14,
      marginTop: 6
    }
  }, actions.map((a, i) => /*#__PURE__*/React.createElement("button", {
    key: i,
    type: "button",
    onClick: a.onClick,
    style: {
      background: 'none',
      border: 0,
      padding: 0,
      cursor: 'pointer',
      fontFamily: 'inherit',
      fontSize: 12,
      fontWeight: 600,
      color: a.muted ? 'var(--fg-muted)' : t.accent
    }
  }, a.label)))));
}
Object.assign(__ds_scope, { Alert });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/Alert/Alert.jsx", error: String((e && e.message) || e) }); }

// components/Button/Button.jsx
try { (() => {
const BUTTON_VARIANTS = {
  primary: {
    bg: '#8B9EC4',
    bgHover: '#5C6F95',
    fg: '#FFFFFF',
    border: '#8B9EC4',
    borderHover: '#5C6F95'
  },
  secondary: {
    bg: '#FFFFFF',
    bgHover: '#FBFBF9',
    fg: '#1A1A2E',
    border: '#DDD9CC',
    borderHover: '#C7C2B2'
  },
  ghost: {
    bg: 'transparent',
    bgHover: '#F4F3EE',
    fg: '#1A1A2E',
    border: 'transparent',
    borderHover: 'transparent'
  },
  danger: {
    bg: '#A84444',
    bgHover: '#8A3535',
    fg: '#FFFFFF',
    border: '#A84444',
    borderHover: '#8A3535'
  }
};
const BUTTON_SIZES = {
  sm: {
    fontSize: 13,
    padding: '6px 10px',
    minHeight: 32
  },
  md: {
    fontSize: 14,
    padding: '8px 14px',
    minHeight: 38
  },
  lg: {
    fontSize: 15,
    padding: '12px 18px',
    minHeight: 44
  }
};
function Button({
  variant = 'primary',
  size = 'md',
  icon,
  disabled = false,
  fullWidth = false,
  type = 'button',
  onClick,
  children
}) {
  const [hover, setHover] = React.useState(false);
  const v = BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.primary;
  const s = BUTTON_SIZES[size] || BUTTON_SIZES.md;
  const on = hover && !disabled;
  return /*#__PURE__*/React.createElement("button", {
    type: type,
    disabled: disabled,
    onClick: onClick,
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    style: {
      fontFamily: 'var(--font-body)',
      fontWeight: 600,
      fontSize: s.fontSize,
      lineHeight: 1.2,
      padding: s.padding,
      minHeight: s.minHeight,
      borderRadius: 10,
      background: on ? v.bgHover : v.bg,
      color: v.fg,
      border: `1px solid ${on ? v.borderHover : v.border}`,
      display: fullWidth ? 'flex' : 'inline-flex',
      width: fullWidth ? '100%' : undefined,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      transition: 'background 120ms, border-color 120ms'
    }
  }, icon, children);
}
Object.assign(__ds_scope, { Button });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/Button/Button.jsx", error: String((e && e.message) || e) }); }

// components/FilterChip/FilterChip.jsx
try { (() => {
function FilterChip({
  active = false,
  onClick,
  onRemove,
  children
}) {
  const [hover, setHover] = React.useState(false);
  return /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClick,
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    style: {
      fontFamily: 'var(--font-body)',
      fontSize: 12,
      fontWeight: 500,
      lineHeight: 1.2,
      padding: '6px 10px',
      borderRadius: 10,
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      background: active ? '#8B9EC4' : hover ? '#FBFBF9' : '#FFFFFF',
      color: active ? '#FFFFFF' : '#1A1A2E',
      border: `1px solid ${active ? '#8B9EC4' : '#DDD9CC'}`,
      transition: 'background 120ms'
    }
  }, children, active && onRemove && /*#__PURE__*/React.createElement("span", {
    role: "button",
    "aria-label": "Remove filter",
    onClick: e => {
      e.stopPropagation();
      onRemove();
    },
    style: {
      fontSize: 11,
      opacity: 0.85
    }
  }, "\xD7"));
}
Object.assign(__ds_scope, { FilterChip });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/FilterChip/FilterChip.jsx", error: String((e && e.message) || e) }); }

// components/KPITile/KPITile.jsx
try { (() => {
function KPITile({
  label,
  value,
  delta,
  flagged = false
}) {
  const flagColor = '#7A2D2D';
  return /*#__PURE__*/React.createElement("div", {
    style: {
      background: flagged ? '#FDF4F4' : '#FFFFFF',
      border: `1px solid ${flagged ? '#A84444' : '#DDD9CC'}`,
      borderRadius: 16,
      padding: 16,
      minHeight: 124,
      boxSizing: 'border-box',
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
      fontFamily: 'var(--font-body)'
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 11,
      letterSpacing: '0.06em',
      textTransform: 'uppercase',
      color: 'var(--fg-muted)',
      fontWeight: 600
    }
  }, label), /*#__PURE__*/React.createElement("div", {
    style: {
      fontVariantNumeric: 'tabular-nums',
      fontSize: 26,
      fontWeight: 600,
      lineHeight: 1.1,
      letterSpacing: '-0.01em',
      color: flagged ? flagColor : 'var(--fg-strong)'
    }
  }, value), /*#__PURE__*/React.createElement("div", {
    style: {
      marginTop: 'auto',
      fontSize: 12,
      fontWeight: 500,
      fontVariantNumeric: 'tabular-nums',
      color: flagged ? flagColor : 'var(--fg-muted)'
    }
  }, delta ?? '—'));
}
Object.assign(__ds_scope, { KPITile });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/KPITile/KPITile.jsx", error: String((e && e.message) || e) }); }

// components/StatusBadge/StatusBadge.jsx
try { (() => {
const STATUS_STYLES = {
  healthy: {
    bg: '#E8F0EB',
    fg: '#28543C',
    border: '#3D7A5A',
    dot: '#3D7A5A'
  },
  watch: {
    bg: '#FBF4D9',
    fg: '#5C4A0F',
    border: '#7A6418',
    dot: '#7A6418'
  },
  urgent: {
    bg: '#F4E1E1',
    fg: '#7A2D2D',
    border: '#A84444',
    dot: '#A84444'
  },
  neutral: {
    bg: '#F4F3EE',
    fg: '#45495E',
    border: 'transparent',
    dot: null
  }
};
function StatusBadge({
  status = 'neutral',
  fixedWidth = true,
  children
}) {
  const s = STATUS_STYLES[status] || STATUS_STYLES.neutral;
  return /*#__PURE__*/React.createElement("span", {
    style: {
      fontFamily: 'var(--font-body)',
      fontSize: 11,
      fontWeight: 600,
      letterSpacing: '0.01em',
      padding: '2px 8px',
      borderRadius: 999,
      background: s.bg,
      color: s.fg,
      border: `1px solid ${s.border}`,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      minWidth: fixedWidth ? 84 : undefined,
      whiteSpace: 'nowrap'
    }
  }, s.dot && /*#__PURE__*/React.createElement("span", {
    style: {
      width: 6,
      height: 6,
      borderRadius: 999,
      background: s.dot
    }
  }), children);
}
Object.assign(__ds_scope, { StatusBadge });
})(); } catch (e) { __ds_ns.__errors.push({ path: "components/StatusBadge/StatusBadge.jsx", error: String((e && e.message) || e) }); }

__ds_ns.Alert = __ds_scope.Alert;

__ds_ns.Button = __ds_scope.Button;

__ds_ns.FilterChip = __ds_scope.FilterChip;

__ds_ns.KPITile = __ds_scope.KPITile;

__ds_ns.StatusBadge = __ds_scope.StatusBadge;

})();
