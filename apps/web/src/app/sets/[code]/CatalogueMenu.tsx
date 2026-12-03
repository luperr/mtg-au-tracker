"use client";

import { useRouter } from "next/navigation";
import { Dropdown, OptionItem } from "@/app/Dropdown";

type CatalogueOption = { label: string; href: string; selected: boolean };

export function CatalogueMenu({ label, ariaLabel, options }: { label: string; ariaLabel: string; options: CatalogueOption[] }) {
  const router = useRouter();
  return (
    <Dropdown label={label} ariaLabel={ariaLabel} align="right" closeOnSelect buttonClassName="h-9">
      <div className="py-1">
        {options.map((option) => (
          <OptionItem key={option.label} label={option.label} checked={option.selected}
            onClick={() => { if (!option.selected) router.push(option.href); }} />
        ))}
      </div>
    </Dropdown>
  );
}
