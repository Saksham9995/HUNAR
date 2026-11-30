import React from "react";

export function BrandLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const iconCls = size === "sm" ? "w-7 h-7" : size === "lg" ? "w-11 h-11" : "w-9 h-9";
  const textCls = size === "sm" ? "text-lg" : size === "lg" ? "text-2xl" : "text-xl";

  return (
    <span className="inline-flex items-center gap-2 font-bold tracking-tight select-none">
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className={iconCls}
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="16" fill="#111827" />
        <path
          d="M14 30L32 14L50 30V49C50 51.2091 48.2091 53 46 53H18C15.7909 53 14 51.2091 14 49V30Z"
          fill="#FFFFFF"
          fillOpacity="0.12"
          stroke="#FFFFFF"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        <path
          d="M23 36C23 32.5 27 30 32 30C37 30 41 32.5 41 36"
          stroke="#FBBF24"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <circle cx="26" cy="42" r="3" fill="#FFFFFF" />
        <circle cx="38" cy="42" r="3" fill="#FBBF24" />
      </svg>
      <span className={`${textCls} text-gray-900`}>
        Hun<span className="text-amber-500">ar</span>
      </span>
    </span>
  );
}
