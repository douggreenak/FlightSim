/**
 * Where a few switches are in the 737 cockpit, in cockpit metres, for clicking them. The fuel panel's are
 * placed from the lenses above them (tools/make_lamp_spots.py): each toggle sits about 3 cm forward of its
 * lamp along the slope of the panel. The fuel levers are on the pedestal, behind the thrust levers. These are
 * estimates from the model's drawing: `pose=lampsAll:1` in a link marks them in green, to check by eye.
 */
export type Place = [number, number, number];

export interface SwitchSpot { name: string; at: Place; label: string }

const forward = (x: number, y: number, z: number, along: number): Place => [x, y - 0.47 * along + 0.009, z - 0.88 * along - 0.005];

export const FUEL_SWITCHES: SwitchSpot[] = [
  { name: 'pump-0', label: 'Fuel pump, left aft', at: forward(-0.3246, 0.5481, -0.3444, 0.035) },
  { name: 'pump-1', label: 'Fuel pump, left forward', at: forward(-0.2961, 0.5481, -0.3444, 0.035) },
  { name: 'pump-2', label: 'Fuel pump, right forward', at: forward(-0.2556, 0.5481, -0.3444, 0.035) },
  { name: 'pump-3', label: 'Fuel pump, right aft', at: forward(-0.2271, 0.5481, -0.3444, 0.035) },
  { name: 'pump-4', label: 'Fuel pump, centre left', at: forward(-0.2901, 0.5729, -0.2982, 0.022) },
  { name: 'pump-5', label: 'Fuel pump, centre right', at: forward(-0.2616, 0.5729, -0.2982, 0.022) },
  { name: 'crossfeed', label: 'Crossfeed', at: forward(-0.2759, 0.6021, -0.2528, 0.024) },
];

export const FUEL_LEVERS: SwitchSpot[] = [
  { name: 'lever-0', label: 'Fuel lever 1', at: [-0.0245, -0.272, -0.28] },
  { name: 'lever-1', label: 'Fuel lever 2', at: [0.0015, -0.272, -0.28] },
];
