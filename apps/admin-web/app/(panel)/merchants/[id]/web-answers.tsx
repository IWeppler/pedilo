import { toArgentineMobile } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";

import { DeleteContact } from "@/components/contacts/delete-contact";
import { facts } from "@/components/contacts/person";
import { SurveyAnswerList } from "@/components/contacts/survey-answers";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

/** Lo que contestó en la web antes de registrarse, si dejó el mismo celular. */
export async function WebAnswers({ phone }: { phone: string }) {
  const mobile = toArgentineMobile(phone);
  if (!mobile) return null;
  const { items } = await adminCall((api) => api.GET("/v1/admin/interest", { params: { query: { audience: "MERCHANT", q: mobile.slice(4) } } }));
  const contact = items.find((c) => c.phone === mobile);
  if (!contact) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Lo que contestó en la web</h2>
        </CardTitle>
        <CardDescription>Se anotó el {formatDateTime(contact.createdAt)}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 text-sm">
        {contact.survey ? (
          <SurveyAnswerList audience="MERCHANT" answers={contact.survey} />
        ) : (
          <dl className="grid gap-3">
            {facts(contact.answers).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div>
          <DeleteContact id={contact.id} name={contact.name ?? "este comercio"} label="Eliminar lo que contestó" />
        </div>
      </CardContent>
    </Card>
  );
}
