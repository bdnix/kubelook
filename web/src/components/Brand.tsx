import dark from '../assets/brand/mark-dark.webp';
import light from '../assets/brand/mark-light.webp';
import { GLINT, KUBE, LOOK, WORD_BOX } from './brandWord';
import './brand.css';

/** The hexagon with the magnifier: outlined in navy on light pages and in white on dark ones. */
export function Mark({ size }: { size: number }) {
  return (
    <span className="brand-mark" aria-hidden>
      <img src={light} width={size} height={size} alt="" />
      <img src={dark} width={size} height={size} alt="" />
    </span>
  );
}

/** The word "kubelook" in the two colours of the brand. */
export function Word({ height }: { height: number }) {
  return (
    <svg className="brand-word" viewBox={WORD_BOX} height={height} aria-hidden>
      {KUBE.map((d) => (
        <path key={d.slice(0, 30)} d={d} />
      ))}
      <g className="brand-look">
        {LOOK.map((d) => (
          <path key={d.slice(0, 30)} d={d} />
        ))}
      </g>
      <path className="brand-glint" d={GLINT} />
    </svg>
  );
}
