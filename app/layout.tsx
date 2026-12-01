import './globals.css';
import type { Metadata } from 'next';
export const metadata:Metadata={title:'Future Movie | Киноны ертөнц таны гарт',description:'Кино, олон ангит цувралын Монгол платформ',manifest:'/manifest.webmanifest',icons:{icon:[{url:'/fm-icon?size=32',sizes:'32x32',type:'image/png'}],apple:[{url:'/fm-icon?size=180',sizes:'180x180',type:'image/png'}]},appleWebApp:{capable:true,title:'Future Movie',statusBarStyle:'default'}};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="mn"><body>{children}</body></html>}
