import './globals.css';
import type { Metadata } from 'next';
export const metadata:Metadata={title:'Future Movie | Киноны ертөнц таны гарт',description:'Кино, олон ангит цувралын Монгол платформ'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="mn"><body>{children}</body></html>}
