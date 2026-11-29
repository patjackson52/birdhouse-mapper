import Link from "@/lib/public-cache/Link";
import type { Item, ItemType, CustomField } from "@/lib/types";
import StatusBadge from "./StatusBadge";
import { formatShortDate } from "@/lib/utils";
import { formatDistance } from "@/lib/location/utils";
import { IconRenderer } from '@/components/shared/IconPicker';

interface ItemCardProps {
  item: Item;
  itemType?: ItemType;
  customFields?: CustomField[];
  distance?: number | null;
}

export default function ItemCard({
  item,
  itemType,
  customFields,
  distance,
}: ItemCardProps) {
  return (
    <Link
      href={`/?item=${item.id}`}
      className="card hover:shadow-md transition-shadow block"
    >
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-center gap-2">
          {itemType && <IconRenderer icon={itemType.icon} size={18} />}
          <h3 className="font-heading font-semibold text-forest-dark text-lg">
            {item.name}
          </h3>
        </div>
        <StatusBadge status={item.status} />
      </div>
      {/* Render custom field values */}
      {customFields && customFields.length > 0 && (
        <div className="space-y-0.5 mb-2">
          {customFields
            .filter((f) => item.custom_field_values[f.id] != null)
            .slice(0, 2)
            .map((field) => (
              <p key={field.id} className="text-sm text-forest">
                {field.name}: {String(item.custom_field_values[field.id])}
              </p>
            ))}
        </div>
      )}
      {item.description && (
        <p className="text-sm text-sage line-clamp-2 mb-3">
          {item.description}
        </p>
      )}
      <div className="flex items-center justify-between text-xs text-sage">
        {itemType && <span>{itemType.name}</span>}
        <div className="flex items-center gap-2">
          {distance != null && (
            <span className="text-forest font-medium">
              {formatDistance(distance)}
            </span>
          )}
          <span>
            {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
          </span>
        </div>
      </div>
    </Link>
  );
}
