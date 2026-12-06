/**
 * Instruction text for OSRM-compatible manoeuvres.
 * Mapbox Directions returns `maneuver.instruction`; the OSRM demo server does not, so the
 * normaliser generates equivalent English text from the manoeuvre type, modifier and road name.
 */

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const CARDINALS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];

export function cardinal(bearing: number): string {
  return CARDINALS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8]!;
}

function side(modifier: string | null): string {
  return modifier?.includes('left') ? 'left' : 'right';
}

function onto(name: string | null): string {
  return name ? ` onto ${name}` : '';
}

export function generateInstruction(input: {
  type: string;
  modifier: string | null;
  name: string | null;
  exit: number | null;
  bearingAfter: number | null;
}): string {
  const { type, modifier, name, exit, bearingAfter } = input;
  const mod = modifier ?? 'straight';
  const turnPhrase =
    mod === 'uturn' ? 'Make a U-turn' : mod === 'straight' ? 'Continue straight' : `Turn ${mod}`;

  switch (type) {
    case 'depart':
      return `Head ${cardinal(bearingAfter ?? 0)}${name ? ` on ${name}` : ''}`;
    case 'arrive':
      if (modifier && modifier !== 'straight') return `Arrive at destination, on the ${side(modifier)}`;
      return 'Arrive at destination';
    case 'turn':
      return `${turnPhrase}${onto(name)}`;
    case 'new name':
      return name ? `Continue onto ${name}` : 'Continue';
    case 'continue':
      if (mod === 'straight') return name ? `Continue on ${name}` : 'Continue straight';
      if (mod === 'uturn') return `Make a U-turn${onto(name)}`;
      return `Keep ${side(mod)}${onto(name)}`;
    case 'merge':
      return `Merge${modifier && modifier !== 'straight' ? ` ${side(modifier)}` : ''}${onto(name)}`;
    case 'on ramp':
      return `Take the ramp on the ${side(modifier)}${name ? ` towards ${name}` : ''}`;
    case 'off ramp':
      return `Take the exit on the ${side(modifier)}${name ? ` towards ${name}` : ''}`;
    case 'fork':
      return `Keep ${side(modifier)} at the fork${onto(name)}`;
    case 'end of road':
      return `${mod === 'uturn' ? 'Make a U-turn' : `Turn ${side(mod)}`} at the end of the road${onto(name)}`;
    case 'roundabout':
    case 'rotary': {
      const kind = type === 'rotary' ? 'rotary' : 'roundabout';
      if (exit && exit >= 1 && exit <= ORDINALS.length) {
        return `At the ${kind}, take the ${ORDINALS[exit - 1]} exit${onto(name)}`;
      }
      return `Enter the ${kind}${onto(name)}`;
    }
    case 'roundabout turn':
      return `At the roundabout, ${mod === 'straight' ? 'continue straight' : `turn ${side(mod)}`}${onto(name)}`;
    case 'exit roundabout':
    case 'exit rotary':
      return `Exit the ${type === 'exit rotary' ? 'rotary' : 'roundabout'}${onto(name)}`;
    default:
      return name ? `Continue on ${name}` : 'Continue';
  }
}
