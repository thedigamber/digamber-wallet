import type { AtRule, Container, Declaration, Plugin, Rule } from 'postcss';

const MIX = /color-mix\(\s*in (?:oklab|srgb)\s*,\s*var\((--[\w-]+)\)\s*([\d.]+)%\s*,\s*transparent\s*\)/g;
const BLEND = /color-mix\(\s*in (?:oklab|srgb)\s*,\s*(var\(--[\w-]+\))\s*([\d.]+)%\s*,\s*(var\(--[\w-]+\)|#[\da-f]+)\s*\)/gi;
const SCREEN = /(\d)[ds]v([hw])\b/g;
const HEX = /^#(?:([\da-f])([\da-f])([\da-f])|([\da-f]{2})([\da-f]{2})([\da-f]{2}))$/i;
const MOVES: Record<string, (value: string) => string> = {
  translate: (value) => `translate(${value.trim().split(/\s+(?![^(]*\))/).join(', ')})`,
  rotate: (value) => `rotate(${value.trim()})`,
};

function channels(value: string): string | null {
  const m = HEX.exec(value.trim());
  if (!m) return null;
  const parts = m[1] ? [m[1] + m[1], m[2] + m[2], m[3] + m[3]] : [m[4], m[5], m[6]];
  return parts.map((p) => parseInt(p, 16)).join(' ');
}

function inside(node: Container | undefined, test: (at: AtRule) => boolean): boolean {
  for (let n = node; n && n.type !== 'root'; n = n.parent as Container | undefined) {
    if (n.type === 'atrule' && test(n as AtRule)) return true;
  }
  return false;
}

export function olderEngines(): Plugin {
  return {
    postcssPlugin: 'older-engines',
    OnceExit(root, { AtRule: At }) {
      const plain = new Map<string, boolean>();
      root.walkDecls(/^--/, (d) => {
        if (/^(initial|inherit)$/.test(d.value)) return;
        plain.set(d.prop, (plain.get(d.prop) ?? true) && channels(d.value) !== null);
      });

      const used = new Set<string>();
      root.walkAtRules('supports', (at) => {
        if (!at.params.includes('color-mix')) return;
        const before = at.prev();
        at.walkDecls((d) => {
          const value = d.value
            .replace(MIX, (all, name: string, share: string) => {
              if (!plain.get(name)) return all;
              used.add(name);
              return `rgb(var(${name}-rgb) / ${Number(share) / 100})`;
            })
            .replace(BLEND, (_, first: string, share: string, second: string) => (Number(share) < 50 ? second : first));
          if (value === d.value || value.includes('color-mix')) return;
          const rule = d.parent as Rule;
          const twin = before?.type === 'rule' && (before as Rule).selector === rule.selector ? (before as Rule) : null;
          const last = twin?.nodes.filter((n): n is Declaration => n.type === 'decl' && n.prop === d.prop).pop();
          if (last) last.value = value;
          else at.before(rule.clone({ nodes: [d.clone({ value })] }));
        });
      });

      root.walkDecls(/^--/, (d) => {
        if (used.has(d.prop)) d.cloneAfter({ prop: `${d.prop}-rgb`, value: channels(d.value) ?? '' });
      });

      root.walkRules((rule) => {
        if (inside(rule.parent as Container, (at) => at.name === 'supports' || at.name.endsWith('keyframes'))) return;
        const own = rule.nodes.filter((n): n is Declaration => n.type === 'decl');
        const tall = own.filter((d) => d.value.search(SCREEN) >= 0);
        if (tall.length) {
          const at = new At({ name: 'supports', params: 'not (height: 1dvh)' });
          at.append(rule.clone({ nodes: tall.map((d) => d.clone({ value: d.value.replace(SCREEN, '$1v$2') })) }));
          rule.after(at);
        }
        const moved = own.filter((d) => d.prop in MOVES);
        if (moved.length) {
          const at = new At({ name: 'supports', params: 'not (translate: 1px)' });
          at.append(rule.clone({ nodes: [moved[0].clone({ prop: 'transform', value: moved.map((d) => MOVES[d.prop](d.value)).join(' ') })] }));
          rule.after(at);
        }
      });
    },
  };
}
