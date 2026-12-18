import { CAMPAIGN_PHASE_LABELS } from "@pedilo/domain";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { removeCampaignImage, saveCampaign, uploadCampaignImage } from "../actions";
import { CampaignStats, whenLabel } from "../campaign-card";
import { CampaignControls } from "../campaign-controls";
import { CampaignForm } from "../campaign-form";
import { CampaignImage } from "../campaign-image";
import { campaignOptions } from "../options";

export default function CampaignPage({ params }: PageProps<"/campaigns/[id]">) {
  return (
    <Suspense fallback={<TableSkeleton rows={5} />}>
      <Campaign params={params} />
    </Suspense>
  );
}

async function Campaign({ params }: { params: PageProps<"/campaigns/[id]">["params"] }) {
  const { id } = await params;
  const [campaign, options] = await Promise.all([adminCall((api) => api.GET("/v1/admin/campaigns/{campaignId}", { params: { path: { campaignId: id } } })), campaignOptions()]);
  const picked = campaign.productIds.length
    ? await adminCall((api) => api.GET("/v1/admin/campaign-products", { params: { query: { cityId: campaign.cityId, ids: campaign.productIds.join(",") } } }))
    : [];
  const byId = new Map(picked.map((p) => [p.productId, p]));
  const products = campaign.productIds.flatMap((pid) => {
    const p = byId.get(pid);
    return p ? [{ productId: p.productId, name: p.name, priceMinor: p.priceMinor, imageUrl: p.imageUrl, merchantName: p.merchant.name }] : [];
  });

  return (
    <>
      <PageHeader
        title={campaign.title}
        description={`${campaign.name} · ${whenLabel(campaign)}`}
        actions={<CampaignControls id={campaign.id} paused={campaign.paused} ended={campaign.phase === "ENDED"} />}
      />
      <Card>
        <CardContent className="grid gap-3">
          <div className="flex items-center gap-2">
            <h2 className="font-medium">Cómo le va</h2>
            <Badge variant={campaign.phase === "LIVE" ? "default" : "outline"}>{CAMPAIGN_PHASE_LABELS[campaign.phase]}</Badge>
          </div>
          <CampaignStats stats={campaign.stats} />
          <p className="text-xs text-muted-foreground">Pedidos completados de clientes que tocaron la campaña y pidieron en ese comercio dentro de las 24 h.</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid gap-3">
          <h2 className="font-medium">Imagen</h2>
          <CampaignImage imageUrl={campaign.imageUrl} upload={uploadCampaignImage.bind(null, campaign.id)} remove={removeCampaignImage.bind(null, campaign.id)} />
        </CardContent>
      </Card>
      <CampaignForm action={saveCampaign.bind(null, campaign.id)} draft={campaign} products={products} options={options} editing />
    </>
  );
}
