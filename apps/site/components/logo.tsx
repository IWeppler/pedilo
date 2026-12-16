import Image from "next/image";
import Link from "next/link";

import arrow from "@/images/voyya-flecha.svg";

export function Logo() {
  return (
    <Link href="/" className="logo">
      <Image src={arrow} alt="" width={25} height={26} unoptimized />
      Voyya
    </Link>
  );
}
