import { PlansService } from '../plans/plans.service';
import { marketingCounter } from '../plans/marketing-usage';
import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { ExternalEffects } from '../events/external-effect';
import { env } from '../config/env';
import { GRAPH, graphPost } from './adapters/adapter';
import { ChannelRow, ChannelsService } from './channels.service';
import { inspectMetaMessagingPermission } from './meta-messaging-inspection';
import type { MetaCommentEvent } from './webhook-parsers';

export type CommentRuleInput = {
  channelId: string;
  name: string;
  providerPostId?: string;
  keywords: string[];
  exclusions: string[];
  reply: string;
  enabled: boolean;
  replyVisibility?: 'public' | 'private';
};

function words(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ـ/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
export function matchesComment(
  body: string,
  rule: Pick<CommentRuleInput, 'keywords' | 'exclusions'>,
) {
  const text = ' ' + words(body) + ' ';
  const includes = (phrase: string) => !!words(phrase) && text.includes(' ' + words(phrase) + ' ');
  return !rule.exclusions.some(includes) && (!rule.keywords.length || rule.keywords.some(includes));
}

@Injectable()
export class MarketingCommentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly channels: ChannelsService,
    private readonly effects: ExternalEffects,
    private readonly plans: PlansService,
  ) {}

  comments(
    tenant: string,
    filters: { page: number; channelType?: 'facebook' | 'instagram'; automatedOnly?: 'true' },
  ) {
    return this.db.withTenant(tenant, async (c) => {
      const rows = (
        await c.query(
          `SELECT mc.id,mc.provider_post_id,mc.author_name,mc.body,mc.created_at,mc.reply_body,mc.replied_at,mc.automation_status,mc.private_reply_at,route.conversation_id,ch.name AS channel_name,ch.type
     FROM marketing_comments mc JOIN channels ch ON ch.id=mc.channel_id
     LEFT JOIN LATERAL (
       SELECT cv.id AS conversation_id FROM contact_channels cc
       JOIN conversations cv ON cv.contact_id=cc.contact_id AND cv.channel_id=cc.channel_id
       WHERE cc.channel_id=mc.channel_id AND cc.external_id=mc.private_recipient_id
       ORDER BY (cv.status<>'closed') DESC,cv.created_at DESC,cv.id LIMIT 1
     ) route ON true
     WHERE ($1::text IS NULL OR ch.type::text=$1) AND (NOT $3::boolean OR mc.automation_status IS NOT NULL)
     ORDER BY mc.created_at DESC,mc.id DESC LIMIT 26 OFFSET $2`,
          [filters.channelType ?? null, (filters.page - 1) * 25, filters.automatedOnly === 'true'],
        )
      ).rows;
      return {
        items: rows.slice(0, 25),
        hasMore: rows.length > 25,
        repliesEnabled: env.EXTERNAL_DELIVERY_ENABLED === 'true',
        privateRepliesEnabled:
          env.EXTERNAL_DELIVERY_ENABLED === 'true' &&
          (await this.plans.getTenantPlan(c)).features.social_private_replies !== false,
      };
    });
  }
  async replyToComment(tenant: string, actor: string | null, id: string, body: string) {
    if (env.EXTERNAL_DELIVERY_ENABLED !== 'true')
      throw new BadRequestException('External replies are disabled in this environment');

    const comment = await this.db.withTenant(
      tenant,
      async (c) =>
        (
          await c.query(
            `SELECT mc.provider_comment_id,mc.replied_at,ch.* FROM marketing_comments mc
    JOIN channels ch ON ch.id=mc.channel_id WHERE mc.id=$1 AND ch.deleted_at IS NULL AND ch.status='active'`,
            [id],
          )
        ).rows[0],
    );
    if (!comment || !['facebook', 'instagram'].includes(comment.type))
      throw new BadRequestException('Comment or active account unavailable');
    if (comment.replied_at) throw new BadRequestException('This comment already has a reply');

    const token = await this.verifiedToken(comment);

    const edge = comment.type === 'facebook' ? 'comments' : 'replies';
    const path = encodeURIComponent(comment.provider_comment_id) + '/' + edge;
    const reply = await this.db.eventScope('marketing-comment-reply:' + id, () =>
      this.effects.execute(tenant, { path, body }, async () => {
        const result = await graphPost(GRAPH + '/' + path, token, { message: body });
        if (typeof result.id !== 'string')
          throw new Error('Meta reply outcome requires reconciliation');
        return { id: result.id };
      }),
    );
    return this.db.withTenant(tenant, async (c) => {
      const result = await c.query(
        `UPDATE marketing_comments SET reply_body=$2,provider_reply_id=$3,replied_at=now(),
       automation_status=CASE WHEN $4 THEN 'sent' ELSE automation_status END
     WHERE id=$1 AND replied_at IS NULL RETURNING replied_at`,
        [id, body, reply.id, actor === null],
      );
      if (result.rowCount)
        await c.query(
          `INSERT INTO audit_logs (tenant_id,actor_id,action,resource_type,resource_id)
     VALUES ($1,$2,'social_comment_reply','marketing_comments',$3)`,
          [tenant, actor, id],
        );
      return { replied: true };
    });
  }

  async replyPrivately(tenant: string, actor: string | null, id: string, text: string) {
    if (env.EXTERNAL_DELIVERY_ENABLED !== 'true')
      throw new BadRequestException('External replies are disabled in this environment');

    const comment = await this.db.withTenant(tenant, async (c) => {
      if ((await this.plans.getTenantPlan(c)).features.social_private_replies === false)
        throw new BadRequestException('Private replies are disabled for this plan');
      return (
        await c.query(
          `SELECT mc.provider_comment_id,mc.private_reply_at,ch.* FROM marketing_comments mc
         JOIN channels ch ON ch.id=mc.channel_id WHERE mc.id=$1 AND ch.deleted_at IS NULL AND ch.status='active'`,
          [id],
        )
      ).rows[0];
    });
    if (!comment || !['facebook', 'instagram'].includes(comment.type))
      throw new BadRequestException('Comment or active account unavailable');
    if (comment.private_reply_at)
      throw new BadRequestException('This comment already has a private reply');

    const token = await this.verifiedPrivateToken(comment);
    const read = async (path: string): Promise<Record<string, unknown>> => {
      const result = await fetch(GRAPH + '/' + path, {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(8000),
      });
      if (!result.ok) throw new BadRequestException('Meta could not verify the comment or Page');
      return result.json();
    };
    const commentId = encodeURIComponent(comment.provider_comment_id);
    const timeField = comment.type === 'instagram' ? 'timestamp' : 'created_time';
    const metadata = await read(commentId + '?fields=' + timeField);
    const age =
      typeof metadata[timeField] === 'string' ? Date.now() - Date.parse(metadata[timeField]) : NaN;
    if (!Number.isFinite(age) || age < 0 || age >= 7 * 86400_000)
      throw new BadRequestException(
        'Meta private replies require a comment created within seven days',
      );
    // The Instagram asset is keyed by its professional-account ID, but its Page token identifies the sending Page.
    const pageId =
      comment.type === 'instagram' ? (await read('me?fields=id')).id : comment.external_id;
    if (typeof pageId !== 'string' || !/^\d+$/.test(pageId))
      throw new BadRequestException('Meta did not return the linked Page ID');

    const path = pageId + '/messages';
    const payload = { recipient: { comment_id: comment.provider_comment_id }, message: { text } };
    const reply = await this.db.eventScope('marketing-comment-private:' + id, () =>
      this.effects.execute(tenant, { path, payload }, async () => {
        const result = await graphPost(GRAPH + '/' + path, token, payload);
        if (typeof result.message_id !== 'string' || typeof result.recipient_id !== 'string')
          throw new Error('Meta private reply outcome requires reconciliation');
        return { messageId: result.message_id, recipientId: result.recipient_id };
      }),
    );
    return this.db.withTenant(tenant, async (c) => {
      const saved = await c.query(
        `UPDATE marketing_comments SET private_reply_at=now(),private_message_id=$2,private_recipient_id=$3,
         automation_status=CASE WHEN $4 THEN 'sent' ELSE automation_status END
         WHERE id=$1 AND private_reply_at IS NULL RETURNING id`,
        [id, reply.messageId, reply.recipientId, actor === null],
      );
      if (saved.rowCount)
        await c.query(
          `INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id)
         VALUES ($1,$2,'social_comment_private_reply','marketing_comments',$3)`,
          [tenant, actor, id],
        );
      return { replied: true };
    });
  }

  private async verifiedPrivateToken(channel: ChannelRow) {
    const token = this.channels.credentials(channel).pageAccessToken;
    const scopes =
      channel.type === 'instagram'
        ? ['pages_messaging', 'instagram_manage_comments']
        : ['pages_messaging'];
    for (const scope of scopes) {
      if ((await inspectMetaMessagingPermission(token, scope)).status !== 'granted')
        throw new BadRequestException('Required Meta permission could not be verified: ' + scope);
    }
    return token;
  }

  private async verifiedToken(channel: ChannelRow) {
    const token = this.channels.credentials(channel).pageAccessToken;
    const scope =
      channel.type === 'facebook' ? 'pages_manage_engagement' : 'instagram_manage_comments';
    if ((await inspectMetaMessagingPermission(token, scope)).status !== 'granted')
      throw new BadRequestException('Required Meta permission could not be verified: ' + scope);
    return token;
  }

  async providerPosts(tenant: string, channelId: string, after?: string) {
    const channel = await this.db.withTenant(
      tenant,
      async (c) =>
        (
          await c.query<ChannelRow & { external_id: string }>(
            "SELECT * FROM channels WHERE id=$1 AND deleted_at IS NULL AND status='active' AND type IN ('facebook','instagram')",
            [channelId],
          )
        ).rows[0],
    );
    if (!channel || !/^\d+$/.test(channel.external_id))
      throw new BadRequestException('An active Facebook or Instagram account is required');

    const instagram = channel.type === 'instagram';
    const token = this.channels.credentials(channel).pageAccessToken;
    const scope = instagram ? 'instagram_basic' : 'pages_read_engagement';
    if ((await inspectMetaMessagingPermission(token, scope)).status !== 'granted')
      throw new BadRequestException('Required Meta permission could not be verified: ' + scope);

    const edge = instagram ? 'media' : 'published_posts';
    const fields = instagram ? 'id,caption' : 'id,message';
    const result = await fetch(
      `${GRAPH}/${channel.external_id}/${edge}?${new URLSearchParams({ fields, limit: '50', ...(after && { after }) })}`,
      {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!result.ok)
      throw new BadRequestException('Meta could not list published posts for this account');
    const payload: {
      data?: { id?: unknown; caption?: unknown; message?: unknown }[];
      paging?: { next?: unknown; cursors?: { after?: unknown } };
    } = await result.json();
    if (!Array.isArray(payload.data)) throw new BadRequestException('Unexpected Meta post list');

    const items = payload.data.flatMap((post) => {
      if (typeof post?.id !== 'string' || !/^\d+(?:_\d+)?$/.test(post.id)) return [];
      const label = instagram ? post.caption : post.message;
      return [{ id: post.id, label: typeof label === 'string' ? label.slice(0, 160) : '' }];
    });
    const cursor = payload.paging?.cursors?.after;
    return {
      items,
      nextCursor:
        payload.paging?.next && typeof cursor === 'string' && cursor.length <= 2048 ? cursor : null,
    };
  }

  rules(tenant: string) {
    return this.db.withTenant(
      tenant,
      async (c) =>
        (
          await c.query(
            `SELECT id,channel_id,name,provider_post_id,keywords,exclusions,reply,enabled,reply_visibility
       FROM marketing_comment_rules ORDER BY created_at DESC,id`,
          )
        ).rows,
    );
  }

  async saveRule(tenant: string, actor: string, input: CommentRuleInput, id?: string) {
    if ([...input.keywords, ...input.exclusions].some((word) => !words(word)))
      throw new BadRequestException('Enter words or phrases for keyword filters');
    const channel = await this.db.withTenant(
      tenant,
      async (c) =>
        (
          await c.query("SELECT * FROM channels WHERE id=$1 AND deleted_at IS NULL AND type IN ('facebook','instagram')", [
            input.channelId,
          ])
        ).rows[0],
    );
    if (!channel) throw new BadRequestException('Choose a Facebook or Instagram account');
    if (input.enabled) {
      if (channel.status !== 'active' || env.EXTERNAL_DELIVERY_ENABLED !== 'true')
        throw new BadRequestException('An active account and external sending are required');
      if (input.replyVisibility === 'private') {
        await this.db.withTenant(tenant, async (c) => {
          if ((await this.plans.getTenantPlan(c)).features.social_private_replies === false)
            throw new BadRequestException('Private replies are disabled for this plan');
        });
        await this.verifiedPrivateToken(channel);
      } else {
        await this.verifiedToken(channel);
      }
    }
    return this.db.withTenant(tenant, async (c) => {
      if (!id) {
        await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
        await this.plans.assertWithinLimit(
          c,
          'social_comment_rules',
          await marketingCounter(c, 'social_comment_rules'),
        );
      }
      const values = [
        input.channelId,
        input.name,
        input.providerPostId ?? null,
        input.keywords,
        input.exclusions,
        input.reply,
        input.enabled,
        input.replyVisibility ?? 'public',
      ];
      const result = id
        ? await c.query(
            `UPDATE marketing_comment_rules SET channel_id=$1,name=$2,provider_post_id=$3,keywords=$4,
         exclusions=$5,reply=$6,enabled=$7,reply_visibility=$8 WHERE id=$9 RETURNING id`,
            [...values, id],
          )
        : await c.query(
            `INSERT INTO marketing_comment_rules(channel_id,name,provider_post_id,keywords,exclusions,reply,enabled,reply_visibility,tenant_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
            [...values, tenant],
          );
      if (!result.rowCount) throw new BadRequestException('Rule not found');
      await c.query(
        `INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id)
         VALUES ($1,$2,$3,'marketing_comment_rules',$4)`,
        [tenant, actor, id ? 'update' : 'insert', result.rows[0].id],
      );
      return { id: result.rows[0].id };
    });
  }

  async receive(channel: ChannelRow, event: MetaCommentEvent) {
    const comment = await this.db.withTenant(channel.tenant_id, async (c) => {
      const stored = (
        await c.query(
          `INSERT INTO marketing_comments (tenant_id,channel_id,provider_comment_id,provider_post_id,author_name,body,provider_author_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (channel_id,provider_comment_id) DO NOTHING RETURNING id`,
          [
            channel.tenant_id,
            channel.id,
            event.externalCommentId,
            event.externalPostId,
            event.authorName ?? null,
            event.text,
            event.authorId,
          ],
        )
      ).rows[0];
      if (!stored || env.EXTERNAL_DELIVERY_ENABLED !== 'true') return null;
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'marketing-comment:' + channel.id + ':' + event.authorId,
      ]);
      const repliedRecently = await c.query(
        `SELECT 1 FROM marketing_comments
         WHERE channel_id=$1 AND provider_author_id=$2 AND automation_status IS NOT NULL
           AND created_at >= now() - interval '24 hours' LIMIT 1`,
        [channel.id, event.authorId],
      );
      if (repliedRecently.rowCount) return null;

      const rules = (
        await c.query<{
          id: string;
          reply: string;
          keywords: string[];
          exclusions: string[];
          reply_visibility: 'public' | 'private';
        }>(
          `SELECT id,reply,keywords,exclusions,reply_visibility FROM marketing_comment_rules
         WHERE channel_id=$1 AND enabled AND (provider_post_id IS NULL OR provider_post_id=$2)
         ORDER BY (provider_post_id IS NOT NULL) DESC,created_at,id`,
          [channel.id, event.externalPostId],
        )
      ).rows;
      const rule = rules.find((candidate) => matchesComment(event.text, candidate));
      if (!rule) return null;
      await c.query('SELECT id FROM tenants FOR NO KEY UPDATE');
      const limit =
        (await this.plans.getTenantPlan(c)).limits.social_automatic_replies_per_month ?? -1;
      if (
        limit !== -1 &&
        (await marketingCounter(c, 'social_automatic_replies_per_month')) >= limit
      )
        return null;
      await c.query(
        "UPDATE marketing_comments SET rule_id=$2,automation_status='attempted' WHERE id=$1",
        [stored.id, rule.id],
      );
      return { id: stored.id, text: rule.reply, visibility: rule.reply_visibility };
    });
    if (!comment) return;
    try {
      if (comment.visibility === 'private')
        await this.replyPrivately(channel.tenant_id, null, comment.id, comment.text);
      else await this.replyToComment(channel.tenant_id, null, comment.id, comment.text);
    } catch {
      await this.db.withTenant(channel.tenant_id, (c) =>
        c.query(
          "UPDATE marketing_comments SET automation_status='review' WHERE id=$1 AND automation_status='attempted'",
          [comment.id],
        ),
      );
    }
  }
}
