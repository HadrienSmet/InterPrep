import "./logo.scss";

type LogoProps = {
	readonly size?: number;
};

/** "iP" monogram drawn on an 8×8 grid; filled with currentColor so it follows the theme */
export const Logo = ({ size = 24 }: LogoProps) => (
	<svg className="logo" width={size} height={size} viewBox="0 0 8 8" aria-hidden="true" focusable="false">
		<rect x="0" y="0" width="2" height="2" />
		<path d="M3 0H5.5A2.5 2.5 0 0 1 5.5 5H2V8H0V3H5.5A0.5 0.5 0 0 0 5.5 2H3Z" />
		<rect x="3" y="6" width="2" height="2" />
	</svg>
);
