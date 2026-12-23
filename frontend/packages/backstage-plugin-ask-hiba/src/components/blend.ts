// Mixes a colour over a base into 1 opaque colour: what `alpha(colour, amount)` shows over the base.
// The contrast tests need an opaque colour, because `getContrastRatio` ignores the alpha channel.
import { decomposeColor, recomposeColor } from '@material-ui/core/styles';

export const blend = (colour: string, base: string, amount: number): string => {
  const top = decomposeColor(colour).values;
  const bottom = decomposeColor(base).values;
  const mix = (channel: number): number =>
    Math.round((top[channel] ?? 0) * amount + (bottom[channel] ?? 0) * (1 - amount));
  return recomposeColor({ type: 'rgb', values: [mix(0), mix(1), mix(2)] });
};
