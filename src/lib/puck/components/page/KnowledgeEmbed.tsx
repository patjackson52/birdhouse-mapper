'use client';

import { useEffect, useState } from 'react';
import { getKnowledgeItem, getAttachments } from '@/lib/knowledge/actions';
import KnowledgeRenderer from '@/components/knowledge/KnowledgeRenderer';
import type { PublicKnowledge } from '@/lib/public-cache/view';
import { usePublicCache } from '@/lib/public-cache/client';
import type { KnowledgeEmbedProps } from '../../types';

export function KnowledgeEmbed({ knowledgeItemId, showTitle = true, showAttachments = true, textSize = 'medium' }: KnowledgeEmbedProps) {
  const prepared = usePublicCache();
  const [item, setItem] = useState<PublicKnowledge | null>(null);
  const [attachments, setAttachments] = useState<Array<{ vault_item_id: string; file_name: string; mime_type: string | null; file_size: number }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (prepared.prepared) {
      setItem(prepared.view?.knowledge.find(item => item.id === knowledgeItemId) ?? null);
      setAttachments(showAttachments ? prepared.view?.attachments[knowledgeItemId] ?? [] : []);
      setLoading(false); return;
    }
    if (!knowledgeItemId) {
      setLoading(false);
      return;
    }

    async function load() {
      const { item: data } = await getKnowledgeItem(knowledgeItemId);
      setItem(data);

      if (data && showAttachments) {
        const { attachments: attachData } = await getAttachments(knowledgeItemId);
        setAttachments(attachData);
      }

      setLoading(false);
    }
    load();
  }, [knowledgeItemId, showAttachments, prepared.view?.revision]);

  if (loading) {
    return <div className="animate-pulse h-32 bg-sage-light rounded-lg mx-auto max-w-4xl" />;
  }

  if (!item) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 text-center">
        <p className="text-sage text-sm">
          {knowledgeItemId ? 'Knowledge article not found.' : 'Select a knowledge article.'}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <KnowledgeRenderer
        item={item}
        showTitle={showTitle}
        showAttachments={showAttachments}
        textSize={textSize === 'xl' ? 'large' : textSize}
        attachments={attachments}
      />
    </div>
  );
}
