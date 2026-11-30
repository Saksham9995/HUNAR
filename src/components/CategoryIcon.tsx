import React from "react";
import {
  Wrench,
  Zap,
  Hammer,
  ChefHat,
  Sparkles,
  Wind,
  Tv,
  Paintbrush,
  ShieldAlert,
  HelpCircle,
} from "lucide-react";

const ICON_MAP = {
  Wrench,
  Zap,
  Hammer,
  ChefHat,
  Sparkles,
  Wind,
  Tv,
  Paintbrush,
  ShieldAlert,
};

export function CategoryIcon({
  name,
  className = "w-6 h-6",
}: {
  name: string;
  className?: string;
}) {
  const Icon = ICON_MAP[name as keyof typeof ICON_MAP] || HelpCircle;
  return <Icon className={className} />;
}
