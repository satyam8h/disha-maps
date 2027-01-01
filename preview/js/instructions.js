// Turn-by-turn helpers: map engine maneuver codes to icons, and (for the OSRM fallback)
// build readable and speakable instructions. Pure functions.

/** Valhalla maneuver type -> { icon, flip }. See the Valhalla route API reference. */
export function valhallaIcon(type) {
  switch (type) {
    case 1: case 2: case 3: return { icon: 'depart' };
    case 4: case 5: case 6: return { icon: 'flag' };
    case 9: case 18: case 20: case 23: return { icon: 'turn-slight-right' };
    case 10: return { icon: 'turn-right' };
    case 11: return { icon: 'turn-sharp-right' };
    case 12: return { icon: 'uturn' };
    case 13: return { icon: 'uturn', flip: true };
    case 14: return { icon: 'turn-sharp-left' };
    case 15: return { icon: 'turn-left' };
    case 16: case 19: case 21: case 24: return { icon: 'turn-slight-left' };
    case 25: case 37: return { icon: 'merge' };
    case 38: return { icon: 'merge', flip: true };
    case 26: case 27: return { icon: 'roundabout' };
    case 28: case 29: return { icon: 'ferry' };
    default: return { icon: 'arrow-up' }; // continue, becomes, stay straight, ramp straight...
  }
}

export function valhallaKind(type) {
  if (type >= 1 && type <= 3) return 'depart';
  if (type >= 4 && type <= 6) return 'arrive';
  if (type === 26 || type === 27) return 'roundabout';
  if (type === 25 || type === 37 || type === 38) return 'merge';
  if (type === 12 || type === 13) return 'uturn';
  if ([9, 10, 11, 14, 15, 16].includes(type)) return 'turn';
  if ([17, 18, 19, 20, 21, 22, 23, 24].includes(type)) return 'ramp';
  if (type === 28 || type === 29) return 'ferry';
  return 'continue';
}

export function osrmIcon(type, modifier = '') {
  if (type === 'depart') return { icon: 'depart' };
  if (type === 'arrive') return { icon: 'flag' };
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn' || type === 'exit roundabout' || type === 'exit rotary') return { icon: 'roundabout' };
  if (type === 'merge') return { icon: 'merge', flip: modifier.includes('left') };
  switch (modifier) {
    case 'uturn': return { icon: 'uturn' };
    case 'sharp right': return { icon: 'turn-sharp-right' };
    case 'right': return { icon: 'turn-right' };
    case 'slight right': return { icon: 'turn-slight-right' };
    case 'sharp left': return { icon: 'turn-sharp-left' };
    case 'left': return { icon: 'turn-left' };
    case 'slight left': return { icon: 'turn-slight-left' };
    default: return { icon: 'arrow-up' };
  }
}

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const compassWord = (deg) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Readable instruction for an OSRM step. */
export function osrmStepText(step) {
  const m = step.maneuver || {};
  const name = step.name || '';
  const onto = name ? ` onto ${name}` : '';
  const on = name ? ` on ${name}` : '';
  const mod = m.modifier || '';
  switch (m.type) {
    case 'depart': return `Head ${compassWord(m.bearing_after ?? 0)}${on}`;
    case 'arrive':
      return mod.includes('left') ? 'Arrive at your destination, on the left'
        : mod.includes('right') ? 'Arrive at your destination, on the right' : 'Arrive at your destination';
    case 'turn':
    case 'end of road':
      if (mod === 'uturn') return `Make a U-turn${on}`;
      if (mod === 'straight') return `Continue straight${on}`;
      return `${m.type === 'end of road' ? 'At the end of the road, turn' : 'Turn'} ${mod || 'ahead'}${onto}`;
    case 'new name': return `Continue${onto}`;
    case 'merge': return `Merge${mod && mod !== 'straight' ? ' ' + mod : ''}${onto}`;
    case 'on ramp': return `Take the ramp${mod && mod !== 'straight' ? ' on the ' + mod.replace('slight ', '').replace('sharp ', '') : ''}${onto}`;
    case 'off ramp': return `Take the exit${mod && mod !== 'straight' ? ' on the ' + mod.replace('slight ', '').replace('sharp ', '') : ''}${onto}`;
    case 'fork': return `Keep ${mod.replace('slight ', '').replace('sharp ', '') || 'straight'} at the fork${onto}`;
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
      return m.exit ? `At the roundabout, take the ${ordinal(m.exit)} exit${onto}` : `Enter the roundabout${onto}`;
    case 'exit roundabout':
    case 'exit rotary': return `Exit the roundabout${onto}`;
    case 'continue':
      return mod && mod !== 'straight' ? `Continue ${mod}${on}` : `Continue straight${on}`;
    default: return `Continue${on}`;
  }
}

export function stepKindFromOSRM(type) {
  if (type === 'depart') return 'depart';
  if (type === 'arrive') return 'arrive';
  if (/roundabout|rotary/.test(type)) return 'roundabout';
  if (type === 'merge') return 'merge';
  if (type === 'turn' || type === 'end of road') return 'turn';
  if (type === 'on ramp' || type === 'off ramp' || type === 'fork') return 'ramp';
  return 'continue';
}
