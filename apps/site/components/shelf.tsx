import Image from "next/image";

import grocery from "@/images/almacen.webp";
import drinks from "@/images/bebidas-vaso.webp";
import coffee from "@/images/cafeteria.webp";
import burger from "@/images/comida-hamburguesa.webp";
import pharmacy from "@/images/farmacia.webp";
import iceCream from "@/images/heladeria.webp";
import cake from "@/images/pasteleria.webp";

const PRODUCTS = [burger, iceCream, grocery, coffee, drinks, cake, pharmacy];

/** Productos sobre el mostrador. Es decoración: el texto ya dice qué se vende. */
export function Shelf() {
  return (
    <div className="shelf" aria-hidden>
      {PRODUCTS.map((src) => (
        <Image key={src.src} src={src} alt="" loading="eager" sizes="190px" />
      ))}
    </div>
  );
}
