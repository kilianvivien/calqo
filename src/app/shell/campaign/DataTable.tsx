import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import { recordName } from '@/editor/campaign/build';
import { MAX_RECORDS } from '@/editor/campaign/draft';
import type { Campaign, CampaignRecord } from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { fieldClass } from '@/app/shell/fieldClass';

/** The table of a campaign: change one cell, or a column for many rows. */
export function DataTable({
  campaign,
  onChange,
}: {
  campaign: Campaign;
  onChange: (records: CampaignRecord[]) => void;
}) {
  const { t } = useTranslation('editor');
  const [picked, setPicked] = useState<string[]>([]);
  const [column, setColumn] = useState(campaign.columns[0]?.id ?? '');
  const [value, setValue] = useState('');
  const { records } = campaign;

  const set = (ids: string[], key: string, text: string) =>
    onChange(
      records.map((record) => {
        if (!ids.includes(record.id) || record.values[key] === text)
          return record;
        const next: CampaignRecord = {
          ...record,
          values: { ...record.values, [key]: text },
        };
        // The picture belonged to the old file name.
        if (next.images?.[key]) {
          const { [key]: _old, ...images } = next.images;
          next.images = images;
        }
        return next;
      }),
    );
  const all = picked.length === records.length && records.length > 0;

  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          set(picked, column, value);
        }}
      >
        <label className="w-[180px]">
          {t('campaign.setColumn')}
          <select
            className={fieldClass}
            value={column}
            onChange={(event) => setColumn(event.target.value)}
          >
            {campaign.columns.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-[180px] flex-1">
          {t('campaign.setTo')}
          <input
            className={fieldClass}
            value={value}
            maxLength={10_000}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <GlassButton type="submit" disabled={!picked.length}>
          {t('campaign.setRows', { count: picked.length })}
        </GlassButton>
      </form>
      <div className="calqo-scroll overflow-x-auto rounded-[12px] border border-[var(--calqo-divider)]">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="text-left">
              <th className="p-2">
                <input
                  type="checkbox"
                  aria-label={t('campaign.allRows')}
                  checked={all}
                  onChange={() =>
                    setPicked(all ? [] : records.map(({ id }) => id))
                  }
                />
              </th>
              {campaign.columns.map((item) => (
                <th key={item.id} className="min-w-[120px] p-2 font-medium">
                  {item.name}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {records.map((record) => (
              <tr
                key={record.id}
                className="border-t border-[var(--calqo-divider)]"
              >
                <td className="p-2">
                  <input
                    type="checkbox"
                    aria-label={t('campaign.pickRow', {
                      name: recordName(campaign, record),
                    })}
                    checked={picked.includes(record.id)}
                    onChange={(event) =>
                      setPicked((now) =>
                        event.target.checked
                          ? [...now, record.id]
                          : now.filter((id) => id !== record.id),
                      )
                    }
                  />
                </td>
                {campaign.columns.map((item) => (
                  <td key={item.id} className="p-0.5">
                    <input
                      aria-label={`${recordName(campaign, record)}, ${item.name}`}
                      className={`w-full rounded-md bg-transparent px-1.5 py-1 focus:bg-[var(--calqo-glass-thin)] ${
                        !record.values[item.id]?.trim() &&
                        campaign.fields.some(
                          (field) => field.column === item.id,
                        )
                          ? 'outline outline-1 outline-[var(--calqo-danger)]'
                          : ''
                      }`}
                      maxLength={10_000}
                      value={record.values[item.id] ?? ''}
                      onChange={(event) =>
                        set([record.id], item.id, event.target.value)
                      }
                    />
                  </td>
                ))}
                <td className="p-1">
                  <GlassIconButton
                    label={t('campaign.removeRow', {
                      name: recordName(campaign, record),
                    })}
                    onClick={() => {
                      setPicked((now) => now.filter((id) => id !== record.id));
                      onChange(records.filter(({ id }) => id !== record.id));
                    }}
                  >
                    <Trash2 size={13} />
                  </GlassIconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <GlassButton
        disabled={records.length >= MAX_RECORDS}
        onClick={() =>
          onChange([
            ...records,
            {
              id: createId('record'),
              values: Object.fromEntries(
                campaign.columns.map(({ id }) => [id, '']),
              ),
            },
          ])
        }
      >
        <Plus size={14} />
        {t('campaign.addRow')}
      </GlassButton>
    </div>
  );
}
