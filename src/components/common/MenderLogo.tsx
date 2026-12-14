import React from 'react';

interface MenderLogoProps {
  className?: string;
  title?: string;
}

export const MenderLogo: React.FC<MenderLogoProps> = ({
  className = 'w-8 h-8',
  title = 'Mender',
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 512 512"
    className={className}
    role="img"
    aria-label={title}
  >
    <rect width="512" height="512" rx="128" fill="#0077FF" />
    <path
      d="M128 384 V128 L256 280 L384 128 V384"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="48"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
