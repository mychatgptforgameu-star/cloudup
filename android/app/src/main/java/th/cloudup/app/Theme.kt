package th.cloudup.app

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val SkyBlue = Color(0xFF1E88E5)
val Teal = Color(0xFF26C6DA)

private val LightScheme = lightColorScheme(
    primary = SkyBlue,
    onPrimary = Color.White,
    secondary = Teal,
    onSecondary = Color.White,
    background = Color(0xFFF7FAFC),
    onBackground = Color(0xFF14181C),
    surface = Color.White,
    onSurface = Color(0xFF14181C),
    surfaceVariant = Color(0xFFE8EFF5),
    onSurfaceVariant = Color(0xFF3C4750),
)

private val DarkScheme = darkColorScheme(
    primary = Color(0xFF64B5F6),
    onPrimary = Color(0xFF04233F),
    secondary = Color(0xFF4DD0E1),
    onSecondary = Color(0xFF00323B),
    background = Color(0xFF101418),
    onBackground = Color(0xFFE7EBEF),
    surface = Color(0xFF1A1F24),
    onSurface = Color(0xFFE7EBEF),
    surfaceVariant = Color(0xFF262C33),
    onSurfaceVariant = Color(0xFFC2CAD1),
)

@Composable
fun CloudupTheme(
    dark: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (dark) DarkScheme else LightScheme,
        content = content,
    )
}
