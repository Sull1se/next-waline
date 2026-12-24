import 'next-waline/styles.css'
import './page.css'

export const metadata = { title: 'Next Waline · Thread preview' }
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
